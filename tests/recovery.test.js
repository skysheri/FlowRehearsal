import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { prepare } from "../src/workflow.js";
import { simulate, compare } from "../src/simulate.js";
import { serialize } from "../src/report.js";

const get = (name) => JSON.parse(readFileSync("examples/" + name + ".json", "utf8"));
const event = { eventId: "private-event", ...get("event") };
const order = prepare(get("order")),
  keyed = prepare(get("order-keyed"));
const run = (mode, options = {}) => simulate(order, { mode, event, ...options });
const counts = (r) => r.recovery.checks.map((c) => c.count);
const once = [1, 1, 1, 1];

test("sequential delivery hides the gap between check and insert", () => {
  const seq = run("replay", { journal: "check" });
  assert.deepEqual(counts(seq), once);
  assert.deepEqual(seq.recovery.responses[1], {
    delivery: 2,
    status: 200,
    message: "Already processed",
  });
  assert.ok(seq.recovery.passed);
  const race = run("concurrent", { journal: "check" });
  assert.deepEqual(counts(race), [2, 2, 2, 2]);
  assert.deepEqual(
    race.log
      .filter((l) => l.index === 1)
      .slice(0, 2)
      .map((l) => l.outcome),
    ["empty", "empty"],
  );
  assert.ok(race.recovery.responses.every((r) => r.status === 200));
  assert.equal(race.recovery.passed, false);
  assert.equal(race.totals.duplicates, 4);
});
test("atomic claim stops the losing delivery before the first effect", () => {
  const r = run("concurrent");
  const second = r.log.filter((l) => l.delivery === 2);
  assert.deepEqual(
    second.map((l) => l.outcome),
    ["success", "busy"],
  );
  assert.ok(r.log.indexOf(second[1]) < r.log.findIndex((l) => l.effect));
  assert.equal(r.recovery.responses[1].status, 202);
  assert.deepEqual(counts(r), once);
  assert.equal(r.totals.duplicates, 0);
  assert.ok(r.recovery.passed);
});
test("a keyed payment cannot protect other actions in a racy journal", () => {
  const { before, after } = compare(order, keyed, { mode: "concurrent", journal: "check", event });
  assert.deepEqual(counts(before), [2, 2, 2, 2]);
  assert.deepEqual(counts(after), [1, 2, 2, 2]);
  assert.equal(after.recovery.passed, false);
});
test("resume skips charge and insert but delivers the missing receipt and notification", () => {
  const r = run("resume");
  assert.equal(r.target, 2);
  assert.deepEqual(
    r.log.filter((l) => l.effect).map((l) => [l.index, l.delivery]),
    [
      [1, 1],
      [2, 1],
      [3, 2],
      [4, 2],
    ],
  );
  assert.deepEqual(counts(r), once);
  assert.equal(r.recovery.responses[1].message, "Resumed");
  assert.equal(r.totals.protected, 2);
  assert.equal(run("resume", { target: 4 }).recovery.responses[1].message, "Already processed");
});
test("a provider record completes an unknown charge without a second attempt", () => {
  const r = run("unknown", { lookup: "found", retries: 0 });
  assert.equal(r.stats[1].attempts, 1);
  assert.deepEqual(counts(r), once);
  assert.ok(r.log.some((l) => l.outcome === "found"));
  assert.equal(r.totals.retries, 0);
});
test("no retry before expiry, on an inconclusive lookup or without budget", () => {
  for (const options of [
    { age: 29, timeout: 30, lookup: "absent" },
    { lookup: "unknown" },
    { retries: 0, lookup: "absent" },
  ]) {
    const r = run("unknown", options);
    assert.equal(r.stats[1].attempts, 1);
    assert.equal(r.recovery.responses[1].status, 503);
    assert.equal(r.recovery.checks[0].state, "started");
    assert.equal(r.recovery.checks[1].state, "missing");
    assert.equal(r.recovery.passed, false);
    assert.equal(r.totals.retries, 0);
    assert.deepEqual(r.traversed, [0]);
  }
});
test("confirmed absence after timeout spends budget and updates attempted time", () => {
  const r = run("unknown", { lookup: "absent", age: 30, timeout: 30, retries: 2 });
  assert.deepEqual(counts(r), once);
  assert.deepEqual(
    r.log.filter((l) => l.index === 1).map((l) => l.outcome),
    ["claim", "unconfirmed", "absent", "retry"],
  );
  assert.equal(r.recovery.checks[0].attemptedAt, 30);
  assert.equal(r.recovery.checks[0].remaining, 1);
  assert.equal(r.totals.retries, 1);
});
test("a changed write is quarantined despite a done row and the same event ID", () => {
  const r = run("changed", { target: 2, replayPayload: { ...event, amount: 21 } });
  assert.equal(r.recovery.responses[1].status, 409);
  assert.equal(r.recovery.checks[1].state, "conflict");
  assert.equal(r.recovery.passed, false);
  assert.equal(r.totals.duplicates, 0);
  assert.equal(r.log.at(-1).index, 2);
  assert.equal(run("changed").recovery.passed, false);
  assert.equal(
    run("changed", {
      replayPayload: {
        body: { approved: true, total: 84, orderId: "DEMO-1042" },
        eventId: event.eventId,
      },
    }).recovery.passed,
    true,
  );
});
test("only enabled effects along the selected branch get journal rows", () => {
  const source = get("order");
  source.nodes[1].disabled = true;
  const r = simulate(prepare(source), { mode: "concurrent" });
  assert.deepEqual(
    r.recovery.checks.map((c) => c.index),
    [2, 3, 4],
  );
  const flow = prepare(get("approval"));
  const approval = simulate(flow, { mode: "concurrent", event: { body: { approved: false } } });
  assert.ok(!approval.recovery.checks.some((c) => c.index === 2));
  assert.throws(
    () => simulate(flow, { mode: "resume", target: 2, event: { body: { approved: false } } }),
    /reachable/,
  );
});
test("invalid recovery options fail closed", () => {
  for (const item of [
    { lookup: "bogus" },
    { age: -1 },
    { timeout: 0 },
    { age: 0.1 },
    { age: 86401 },
    { journal: "unknown" },
    { target: 0 },
    { retries: 5 },
  ]) {
    assert.throws(() => run("unknown", item));
  }
  assert.throws(() => run("changed", { replayPayload: [] }));
  assert.throws(() => run("changed", { replayPayload: { total: Infinity } }));
});
test("journal data lives for one run and reports contain no raw keys or writes", () => {
  const args = { mode: "changed", event, replayPayload: { token: "private-token" } };
  const r = compare(order, keyed, args);
  assert.deepEqual(compare(order, keyed, args), r);
  for (const format of ["text", "markdown", "json"]) {
    const text = serialize(r, format);
    assert.doesNotMatch(
      text,
      /private-|DEMO-1042|Charge card|stripe.com|fingerprint|token|eventId/,
    );
    assert.match(text, /409/);
  }
  assert.equal(run("concurrent").recovery.passed, true);
});
