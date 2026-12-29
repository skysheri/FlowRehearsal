import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { prepare } from "../src/workflow.js";
import { simulate, compare } from "../src/simulate.js";
import { serialize } from "../src/report.js";

const load = (name) => prepare(JSON.parse(readFileSync("examples/" + name + ".json", "utf8")));
const flow = load("batch"),
  keyed = load("batch-keyed"),
  order = load("order");
const options = {
  mode: "batch",
  items: 8,
  failItems: "2",
  lostItems: "4",
  timeoutItems: "6",
  retryScope: "failed",
};
const run = (extra = {}) => simulate(flow, { ...options, ...extra });
const journal = (extra = {}) =>
  simulate(order, { mode: "unknown", age: 30, timeout: 30, ...extra });
const repeats = (r) => r.log.filter((l) => l.attempt === 2).map((l) => l.item);

test("selective retry fixes a rejection, leaves a lost reply alone and holds a timeout", () => {
  const r = run();
  assert.deepEqual(r.batch.counts, [1, 1, 1, 1, 1, null, 1, 1]);
  assert.equal(r.batch.firstSucceeded, 5);
  assert.equal(r.batch.missing, 0);
  assert.equal(r.batch.unresolved, 1);
  assert.equal(r.batch.passed, false);
  assert.equal(r.totals.effects, 7);
  assert.equal(r.totals.duplicates, 0);
  assert.equal(r.totals.attempts, 9);
  assert.equal(r.totals.retries, 1);
  assert.deepEqual(repeats(r), [2]);
  assert.deepEqual(
    r.log.filter((l) => l.at !== undefined).map((l) => [l.item, l.at, l.outcome]),
    [
      [4, 10, "found"],
      [6, 10, "unresolved"],
      [6, 30, "unresolved"],
      [6, 70, "unresolved"],
    ],
  );
  const review = r.reconciliations[1];
  assert.equal(review.decision, "manual");
  assert.equal(review.keyRef, "event-1/step-2/item-6");
  assert.equal(r.log.filter((l) => l.item === 4 && l.effect).length, 1);
  assert.equal(r.log.find((l) => l.item === 6).effect, null);
});

test("a whole batch waits for all statuses even with per-item keys", () => {
  const c = compare(flow, keyed, { ...options, retryScope: "all" });
  for (const r of [c.before, c.after]) {
    assert.equal(r.batch.held, true);
    assert.equal(r.batch.missing, 1);
    assert.equal(r.batch.unresolved, 1);
    assert.equal(r.totals.attempts, 8);
    assert.equal(r.totals.effects, 6);
    assert.equal(r.batch.passed, false);
    assert.deepEqual(repeats(r), []);
  }
});

test("each possible decisive check stops further lookups without spending retry budget", () => {
  for (const lookup of ["found", "absent"])
    for (const lookupAt of [1, 2, 3]) {
      const r = run({ lookup, lookupAt });
      assert.equal(r.reconciliations[1].checks.length, lookupAt);
      assert.equal(r.reconciliations[1].decision, lookup);
      assert.equal(r.totals.attempts, lookup === "found" ? 9 : 10);
      assert.equal(r.totals.effects, 8);
      assert.equal(r.batch.passed, true);
      assert.equal(r.totals.retries, 1);
      assert.deepEqual(repeats(r), lookup === "found" ? [2] : [2, 6]);
      assert.equal(r.log.filter((l) => l.effect).length, 8);
    }
});

test("a full retry after settlement can duplicate the confirmed timeout and lost reply", () => {
  for (const lookup of ["found", "absent"]) {
    const c = compare(flow, keyed, { ...options, lookup, retryScope: "all" });
    assert.equal(c.before.totals.duplicates, lookup === "found" ? 7 : 6);
    assert.equal(c.before.batch.held, false);
    assert.equal(c.before.log.find((l) => l.item === 4 && l.attempt === 2).duplicate, true);
    assert.equal(c.after.totals.protected, c.before.totals.duplicates);
    assert.equal(c.after.totals.effects, 8);
    assert.equal(c.after.batch.passed, true);
  }
});

test("a status check does not authorize sending with zero budget", () => {
  const r = run({ retries: 0, lookup: "absent" });
  assert.equal(r.batch.missing, 2);
  assert.equal(r.batch.unresolved, 0);
  assert.equal(r.totals.effects, 6);
  assert.equal(r.totals.retries, 0);
  assert.equal(r.batch.passed, false);
  const settled = simulate(flow, { mode: "batch", lostItems: "1-2", retries: 0 });
  assert.equal(settled.batch.passed, true);
  assert.deepEqual(settled.batch.failItems, []);
});

test("timeouts without a rejection never silently create item 33, even at the upper limit", () => {
  const r = simulate(flow, {
    mode: "batch",
    items: 200,
    timeoutItems: "1-200",
    retryScope: "failed",
  });
  assert.deepEqual(r.batch.failItems, []);
  assert.equal(r.batch.unresolved, 200);
  assert.equal(r.batch.missing, 0);
  assert.equal(r.totals.effects, 0);
  assert.equal(r.log.length, 800);
  assert.equal(r.reconciliations.length, 200);
  assert.equal(r.totals.attempts, 200);
  assert.ok(r.batch.counts.every((n) => n === null));
  assert.ok(r.reconciliations.every((x) => x.checks.length === 3 && x.decision === "manual"));
});

test("overlaps and invalid inputs fail without exposing the supplied value", () => {
  for (const extra of [
    { lostItems: "2" },
    { timeoutItems: "4" },
    { timeoutItems: "2-6" },
    { lostItems: "private-value" },
    { timeoutItems: "1-9" },
    { lostItems: "2,2" },
    { lookup: "private-value" },
    { lookupAt: 0 },
    { lookupAt: 4 },
    { lookupAt: 1.5 },
  ]) {
    assert.throws(
      () => run(extra),
      (e) => !e.message.includes("private-value"),
    );
  }
});

test("a provider record is credited only at the decisive journal lookup", () => {
  const early = journal({ age: 29, lookup: "found" });
  assert.equal(early.reconciliations, undefined);
  assert.equal(early.stats[1].effects, 0);
  assert.equal(early.recovery.passed, false);
  const r = journal({ lookup: "found", lookupAt: 3 });
  assert.deepEqual(
    r.reconciliations[0].checks.map((x) => x.at),
    [30, 50, 90],
  );
  assert.equal(r.stats[1].attempts, 1);
  assert.equal(r.stats[1].effects, 1);
  assert.equal(r.recovery.passed, true);
  assert.equal(r.log.find((l) => l.outcome === "unconfirmed").effect, null);
  assert.equal(r.log.find((l) => l.index === 1 && l.effect).at, 90);
  assert.equal(r.recovery.checks[1].attemptedAt, 90);
  const absent = journal({ lookup: "absent", lookupAt: 2, retries: 1 });
  assert.equal(absent.recovery.checks[0].attemptedAt, 50);
  assert.equal(absent.recovery.checks[0].remaining, 0);
  assert.equal(absent.stats[1].attempts, 2);
});

test("manual review keeps a started row locked and emits only synthetic references", () => {
  const event = { eventId: "private-event", body: { orderId: "private-key" } };
  const r = journal({ lookup: "unknown", retries: 4, event });
  assert.equal(r.recovery.checks[0].state, "started");
  assert.equal(r.recovery.responses[1].status, 503);
  assert.equal(r.recovery.checks[0].remaining, 4);
  assert.equal(r.reconciliations[0].decision, "manual");
  assert.equal(r.stats[1].attempts, 1);
  assert.equal(r.recovery.passed, false);
  assert.equal(r.recovery.checks[1].state, "missing");
  for (const result of [r, run({ event })]) {
    for (const format of ["text", "markdown", "json"]) {
      const output = serialize(result, format);
      assert.match(output, /event-1\/step-2/);
      assert.doesNotMatch(output, /private-|Charge card|Send receipts|example\.invalid/);
      if (format !== "json")
        assert.match(output, /unknown → .*unknown → .*unknown · MANUAL REVIEW/);
    }
  }
});
