import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { prepare } from "../src/workflow.js";
import { simulate, compare } from "../src/simulate.js";
import { serialize } from "../src/report.js";

const get = (name = "follow-up") => JSON.parse(readFileSync(`examples/${name}.json`, "utf8"));
const flow = prepare(get());
const options = { mode: "acceptance" };
test("two green responses hide three duplicates only under concurrent check and insert", () => {
  const r = simulate(flow, { ...options, journal: "check" });
  const a = r.acceptance;
  assert.equal(r.target, 2);
  assert.deepEqual(a.sequential, { statuses: [200, 200], passed: true });
  assert.deepEqual(a.concurrent, { statuses: [200, 200], passed: false });
  assert.deepEqual(
    a.steps.map((s) => [s.kind, s.sequential, s.concurrent, s.expected]),
    [
      ["message", 1, 2, 1],
      ["request", 1, 2, 1],
      ["write", 1, 2, 1],
    ],
  );
  assert.equal(a.passed, false);
  assert.equal(r.totals.duplicates, 3);
  assert.equal(r.totals.failures, 0);
  assert.equal(r.totals.effects, 6);
});

test("atomic claim protects all three operations and the observer never adds actions", () => {
  const r = simulate(flow, options);
  const control = simulate(flow, { mode: "concurrent" });
  assert.deepEqual(r.acceptance.concurrent, { statuses: [200, 202], passed: true });
  assert.ok(r.acceptance.passed);
  assert.ok(r.acceptance.steps.every((s) => s.concurrent === 1 && s.sequential === 1));
  assert.equal(r.totals.effects, 3);
  for (const key of ["stats", "totals", "traversed", "log", "findings"])
    assert.deepEqual(r[key], control[key]);
});
test("outage produces an alert preview and an unresolved reply goes to a person", () => {
  const { acceptance: a, reconciliations } = simulate(flow, options);
  assert.deepEqual(
    a.steps.map((s) => [s.failure, s.unknown]),
    [
      ["done", "done"],
      ["failed", "unknown"],
      ["not reached", "not reached"],
    ],
  );
  assert.deepEqual(a.failure, {
    index: 2,
    workflowRef: "workflow-1",
    eventRef: "event-1",
    executionRef: "outage-1",
    state: "failed",
    attempts: 1,
    retries: 0,
    errorTrigger: true,
    manualReview: false,
    replayed: false,
    passed: true,
  });
  assert.deepEqual(a.unknown, {
    ...a.failure,
    executionRef: "lost-reply-1",
    state: "unknown",
    errorTrigger: false,
    manualReview: true,
  });
  assert.deepEqual(
    reconciliations[0].checks.map((c) => c.at),
    [30, 50, 90],
  );
  assert.equal(reconciliations[0].decision, "manual");
});
test("a continued error cannot be counted as an Error Trigger alert", () => {
  for (const onError of ["continueRegularOutput", "continueErrorOutput"]) {
    const raw = get();
    raw.nodes[2].onError = onError;
    const r = simulate(prepare(raw), options);
    assert.equal(r.acceptance.failure.errorTrigger, false);
    assert.equal(r.acceptance.failure.passed, false);
    assert.equal(r.acceptance.passed, false);
    assert.equal(
      r.acceptance.steps[2].failure,
      onError === "continueRegularOutput" ? "done" : "not reached",
    );
    assert.ok(r.findings.some((f) => f.code === "containment"));
    assert.match(serialize(r), /Continued · no Error Trigger/);
  }
});
test("checkpoints respect resolved IF branches, active steps and selected targets", () => {
  const approval = prepare(get("approval"));
  assert.throws(() => simulate(approval, options), /uncertain route/);
  const event = { body: { approved: true } };
  const r = simulate(approval, { ...options, event });
  assert.deepEqual(
    r.acceptance.steps.map((s) => s.index),
    [2, 4],
  );
  assert.throws(
    () => simulate(approval, { ...options, event, target: 3 }),
    /reachable side effect/,
  );
  assert.throws(() => simulate(flow, { ...options, target: 0 }), /reachable side effect/);
  const raw = get();
  raw.nodes[2].disabled = true;
  assert.throws(() => simulate(prepare(raw), { ...options, target: 2 }), /reachable side effect/);
  const last = simulate(flow, { ...options, target: 3 });
  assert.deepEqual(
    last.acceptance.steps.map((s) => s.unknown),
    ["done", "done", "unknown"],
  );
});
test("comparison preserves matching after reordering and rejects disappearing or changed effects", () => {
  const raw = get();
  raw.nodes.reverse();
  const { before, after } = compare(flow, prepare(raw), options);
  assert.equal(before.target, 2);
  assert.equal(after.target, 1);
  assert.equal(after.acceptance.passed, true);
  raw.nodes[0].disabled = true;
  assert.throws(() => compare(flow, prepare(raw), options), /same reachable effects/);
  raw.nodes[0].disabled = false;
  raw.nodes[0].type = "n8n-nodes-base.slack";
  assert.throws(() => compare(flow, prepare(raw), options), /same reachable effects/);
});
test("incident reports contain synthetic references and no imported names or values", () => {
  const raw = get();
  raw.name = "private-workflow";
  raw.nodes[2].id = "private-node";
  raw.nodes[2].parameters.url = "https://private-url.invalid/request";
  const r = simulate(prepare(raw), {
    ...options,
    event: { eventId: "private-id", body: { key: "private-key" } },
  });
  for (const format of ["text", "markdown", "json"]) {
    const report = serialize(r, format);
    assert.doesNotMatch(report, /private-|Create booking|Send follow-up|Update CRM/);
    assert.match(report, /event-1/);
    assert.match(report, /outage-1/);
    assert.match(report, /lost-reply-1/);
  }
  assert.deepEqual(JSON.parse(serialize(r, "json")).acceptance, r.acceptance);
});
