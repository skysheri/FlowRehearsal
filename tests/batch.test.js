import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { prepare } from "../src/workflow.js";
import { simulate, compare } from "../src/simulate.js";
import { serialize } from "../src/report.js";

const example = (name) => JSON.parse(readFileSync("examples/" + name + ".json", "utf8"));
const flow = prepare(example("batch"));
const batch = (options = {}) => simulate(flow, { mode: "batch", ...options });

test("one rejected item can hide 49 duplicates behind a successful retry", () => {
  const run = batch();
  assert.equal(run.totals.attempts, 100);
  assert.equal(run.totals.effects, 99);
  assert.equal(run.totals.duplicates, 49);
  assert.equal(run.totals.failures, 0);
  assert.equal(run.totals.retries, 1);
  assert.equal(run.batch.firstSucceeded, 49);
  assert.equal(run.batch.passed, false);
  assert.equal(run.batch.missing, 0);
  assert.equal(run.batch.counts[32], 1);
  assert.equal(run.batch.counts.filter((n) => n === 2).length, 49);
  assert.deepEqual(
    run.log.filter((l) => l.item === 33).map((l) => l.outcome),
    ["failed", "success"],
  );
  assert.match(serialize(run, "markdown"), /99 \/ 50 · 49 duplicates · 0 missing/);
  assert.match(serialize(run), /item 33 .*Service failure/);
});

test("retrying only the rejected item preserves its number", () => {
  const run = batch({ retryScope: "failed", retries: 4 });
  assert.equal(run.totals.attempts, 51);
  assert.equal(run.batch.retried, 1);
  assert.equal(run.log.at(-1).item, 33);
  assert.equal(run.batch.passed, true);
  assert.deepEqual(run.batch.counts, Array(50).fill(1));
});

test("zero budget leaves a missing item without duplicates", () => {
  const run = batch({ items: 3, failItem: 1, retries: 0 });
  assert.equal(run.totals.failures, 1);
  assert.equal(run.totals.duplicates, 0);
  assert.equal(run.batch.retried, 0);
  assert.equal(run.batch.missing, 1);
  assert.equal(run.batch.passed, false);
  assert.deepEqual(run.batch.counts, [0, 1, 1]);
  const raw = example("batch");
  raw.nodes[1].retryOnFail = false;
  assert.equal(simulate(prepare(raw), { mode: "batch" }).batch.missing, 1);
});

test("comparison aligns the action by ID and suppresses only repeats of the same item", () => {
  const raw = example("batch-keyed");
  raw.nodes.reverse();
  const result = compare(flow, prepare(raw), { mode: "batch" });
  assert.equal(result.after.target, 0);
  assert.equal(result.after.batch.passed, true);
  assert.equal(result.after.batch.keyed, true);
  assert.equal(result.after.totals.effects, 50);
  assert.equal(result.delta.protected, 49);
  assert.equal(result.delta.duplicates, -49);
  assert.equal(result.after.log.at(-1).outcome, "protected");
  assert.equal(result.after.log[82].outcome, "success");
});

test("a shared order key cannot prove per-item protection or leak to reports", () => {
  const raw = example("batch-keyed");
  raw.nodes[1].parameters.headerParameters.parameters[0].value = "={{ $json.privateValue }}";
  const run = simulate(prepare(raw), { mode: "batch", event: { privateValue: "example-secret" } });
  assert.equal(run.totals.duplicates, 49);
  assert.equal(run.batch.keyed, false);
  assert.ok(run.findings.some((f) => f.code === "key" && f.severity === "warning"));
  for (const format of ["text", "json", "markdown"])
    assert.doesNotMatch(
      serialize(run, format),
      /privateValue|example-secret|mail\.example|Send receipts/,
    );
});

test("only an enabled reachable effect can be tested, and only its effects count", () => {
  const approval = prepare(example("approval"));
  const opts = { mode: "batch", target: 4, retries: 1 };
  const run = simulate(approval, { ...opts, event: { body: { approved: true } } });
  assert.equal(run.stats[2].effects, 0);
  assert.equal(run.stats[4].effects, 99);
  assert.equal(run.totals.reached, 1);
  assert.throws(
    () => simulate(approval, { ...opts, event: { body: { approved: false } } }),
    /reached/,
  );
  assert.throws(() => simulate(approval, opts), /routing/);
  const raw = example("batch");
  raw.nodes[1].parameters.method = "GET";
  assert.throws(() => simulate(prepare(raw), { mode: "batch" }), /action/);
  raw.nodes[1].parameters.method = "POST";
  raw.nodes[1].disabled = true;
  assert.throws(() => simulate(prepare(raw), { mode: "batch" }), /action/);
});

test("invalid inputs fail closed and the batch remains bounded", () => {
  for (const options of [
    { items: 1 },
    { items: 201 },
    { items: 2.5 },
    { items: NaN },
    { failItem: 0 },
    { failItem: 51 },
    { failItem: 1.5 },
    { retryScope: "other" },
    { target: 0 },
    { target: "1" },
    { retries: 5 },
  ])
    assert.throws(() => batch(options));
  assert.deepEqual(batch({ items: 2 }).batch.counts, [2, 1]);
  assert.equal(batch({ items: 200, failItem: 200 }).log.length, 400);
});
