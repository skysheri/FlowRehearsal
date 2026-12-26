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

test("ranges and individual rejections produce the same stable retry order", () => {
  const failItems = [34, 17, 5, 33, 32];
  const full = batch({ failItems });
  assert.deepEqual(full, batch({ failItems: "32 - 34, 5,17" }));
  assert.deepEqual(failItems, [34, 17, 5, 33, 32]);
  assert.deepEqual(full.batch.failItems, [5, 17, 32, 33, 34]);
  assert.equal(full.batch.failItem, null);
  assert.equal(full.batch.firstSucceeded, 45);
  assert.equal(full.totals.attempts, 100);
  assert.equal(full.totals.effects, 95);
  assert.equal(full.totals.duplicates, 45);
  assert.equal(full.totals.failures, 0);
  assert.equal(full.batch.passed, false);
  assert.match(serialize(full, "markdown"), /items 5, 17, 32, 33, 34 rejected/);
  const selective = batch({ failItems, retryScope: "failed" });
  assert.deepEqual(
    selective.log.slice(50).map((l) => l.item),
    full.batch.failItems,
  );
  assert.equal(selective.totals.attempts, 55);
  assert.equal(selective.batch.passed, true);
  const missing = batch({ failItems, retries: 0 });
  assert.equal(missing.totals.effects, 45);
  assert.equal(missing.totals.failures, 1);
  assert.equal(missing.batch.missing, 5);
  assert.equal(missing.batch.passed, false);
  assert.equal(missing.totals.duplicates, 0);
});

test("per-item keys protect the original successes but never suppress a rejected item", () => {
  const result = compare(flow, prepare(example("batch-keyed")), {
    mode: "batch",
    failItems: "1,4-5,50",
  });
  assert.equal(result.before.batch.firstSucceeded, 46);
  assert.equal(result.after.totals.protected, 46);
  assert.equal(result.after.totals.effects, 50);
  assert.equal(result.after.batch.passed, true);
  assert.deepEqual(
    result.after.log
      .slice(50)
      .filter((l) => l.effect)
      .map((l) => l.item),
    [1, 4, 5, 50],
  );
});

test("all failed is recoverable, including the 200-item limit", () => {
  for (const retryScope of ["failed", "all"]) {
    const run = batch({ items: 200, failItems: "1-200", retryScope });
    assert.equal(run.batch.firstSucceeded, 0);
    assert.equal(run.batch.retried, 200);
    assert.equal(run.batch.passed, true);
    assert.equal(run.totals.duplicates, 0);
    assert.equal(run.log.length, 400);
  }
  assert.equal(batch({ items: 2, failItems: "1-2", retries: 0 }).batch.missing, 2);
  assert.deepEqual(batch({ failItems: "33" }), batch({ failItem: 33 }));
});

test("malformed or overlapping lists cannot change the denominator or leak input", () => {
  for (const failItems of [
    "",
    " ",
    ",2",
    "2,",
    "2,,3",
    "4-2",
    "2-4,4",
    "0",
    "1-51",
    "1.5",
    "1e2",
    "1-999999999",
    "private-value",
    [],
    [1, 1],
    [1, "2"],
    [null],
    {},
    null,
    2,
  ]) {
    assert.throws(
      () => batch({ failItems }),
      (e) => e.message.includes("rejected items") && !e.message.includes("private-value"),
    );
  }
  assert.throws(() => batch({ failItem: 2, failItems: "2" }), /either/);
});

test("every subset of six items balances attempts and effects under both scopes", () => {
  for (let subset = 1; subset < 64; subset++) {
    const failItems = [1, 2, 3, 4, 5, 6].filter((i) => subset & (1 << (i - 1)));
    for (const retries of [0, 1, 4])
      for (const retryScope of ["all", "failed"]) {
        const run = batch({ items: 6, failItems, retryScope, retries });
        const expected = Array.from(
          { length: 6 },
          (_, n) =>
            Number(!failItems.includes(n + 1)) +
            Number(retries > 0 && (retryScope === "all" || failItems.includes(n + 1))),
        );
        assert.deepEqual(run.batch.counts, expected);
        assert.equal(
          run.totals.effects,
          expected.reduce((a, b) => a + b),
        );
        assert.equal(run.totals.duplicates, expected.filter((n) => n > 1).length);
        assert.equal(run.batch.missing, expected.filter((n) => n === 0).length);
        assert.equal(
          run.batch.passed,
          expected.every((n) => n === 1),
        );
      }
  }
});
