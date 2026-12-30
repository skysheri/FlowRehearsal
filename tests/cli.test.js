import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function cli(...args) {
  const res = spawnSync(process.execPath, ["bin/flowrehearsal.js", ...args], { encoding: "utf8" });
  assert.ifError(res.error);
  return res;
}
const file = "examples/order.json";
test("CLI prints help", () => assert.match(cli("--help").stdout, /--scenario/));
test("CLI reports machine-readable estimates", () => {
  const res = cli(file, "--scenario", "lost", "--format", "json", "--target", "Charge card");
  assert.equal(res.status, 0);
  assert.equal(JSON.parse(res.stdout).totals.duplicates, 1);
});
test("CLI exits 2 on duplicate actions", () => {
  const res = cli(file, "--scenario", "replay", "--fail-on", "duplicate");
  assert.equal(res.status, 2);
  assert.match(res.stdout, /duplicate email/);
});
test("CLI compares the candidate against the baseline", () => {
  const res = cli(
    file,
    "--compare",
    "examples/order-keyed.json",
    "--scenario",
    "lost",
    "--event",
    "examples/event.json",
    "--fail-on",
    "duplicate",
    "--format",
    "markdown",
  );
  assert.equal(res.status, 0);
  assert.match(res.stdout, /duplicates = -1/);
});
test("CLI can fail a regression check", () => {
  const res = cli(
    "examples/order-keyed.json",
    "--compare",
    file,
    "--scenario",
    "lost",
    "--event",
    "examples/event.json",
    "--fail-on",
    "regression",
  );
  assert.equal(res.status, 2);
});
test("CLI handles errors without printing input paths or values", () => {
  for (const args of [
    ["private-file"],
    [file, "--target", "private-node"],
    [file, "--private-flag"],
    [file, "--scenario", "private-scenario"],
    [file, "--retries", "1.2"],
  ]) {
    const res = cli(...args);
    assert.equal(res.status, 1);
    assert.doesNotMatch(res.stderr, /private/);
    assert.equal(res.stdout, "");
  }
});
test("CI checks effects independently of successful responses", () => {
  const race = cli(
    file,
    "--scenario",
    "concurrent",
    "--journal",
    "check",
    "--fail-on",
    "effects",
    "--format",
    "json",
  );
  assert.equal(race.status, 2);
  assert.equal(JSON.parse(race.stdout).recovery.responses[1].status, 200);
  assert.equal(cli(file, "--scenario", "concurrent", "--fail-on", "effects").status, 0);
  assert.equal(
    cli(
      file,
      "--scenario",
      "unknown",
      "--lookup",
      "absent",
      "--age",
      "15",
      "--timeout",
      "30",
      "--fail-on",
      "effects",
    ).status,
    2,
  );
  assert.equal(
    cli(file, "--scenario", "unknown", "--lookup", "absent", "--age", "30", "--fail-on", "effects")
      .status,
    0,
  );
  assert.equal(cli(file, "--scenario", "changed", "--fail-on", "effects").status, 2);
  assert.equal(
    cli(
      file,
      "--scenario",
      "changed",
      "--event",
      "examples/event.json",
      "--replay-payload",
      "examples/event.json",
      "--fail-on",
      "effects",
    ).status,
    0,
  );
});
test("invalid journal switches do not fall back to a normal run", () => {
  for (const args of [
    ["--journal", "atomic"],
    ["--fail-on", "effects"],
    ["--scenario", "unknown", "--timeout", "0"],
    ["--scenario", "unknown", "--age", "1s"],
    ["--scenario", "resume", "--lookup", "absent"],
  ]) {
    assert.equal(cli(file, ...args).status, 1);
  }
});

test("batch policy catches missing and duplicate effects and evaluates the candidate", () => {
  const args = ["examples/batch.json", "--scenario", "batch", "--fail-on", "effects"];
  const repeated = cli(...args);
  assert.equal(repeated.status, 2);
  assert.match(repeated.stdout, /Batch checks · REVIEW/);
  assert.equal(cli(...args, "--retries", "0").status, 2);
  assert.equal(cli(...args, "--retry-scope", "failed").status, 0);
  const fixed = cli(
    ...args,
    "--compare",
    "examples/batch-keyed.json",
    "--items",
    "7",
    "--fail-item",
    "1",
    "--format",
    "json",
  );
  assert.equal(fixed.status, 0);
  const output = JSON.parse(fixed.stdout);
  assert.equal(output.before.batch.failItem, 1);
  assert.equal(output.after.batch.passed, true);
  assert.equal(output.delta.duplicates, -6);
});

test("batch flags reject misplaced, invalid or incompatible inputs", () => {
  for (const flags of [
    ["--items", "10"],
    ["--fail-item", "1"],
    ["--retry-scope", "all"],
    ["--scenario", "batch", "--items", "2.1"],
    ["--scenario", "batch", "--items", "4", "--fail-item", "5"],
    ["--scenario", "batch", "--retry-scope", "private-scope"],
    ["--scenario", "batch", "--journal", "atomic"],
  ]) {
    const res = cli(file, ...flags);
    assert.equal(res.status, 1);
    assert.doesNotMatch(res.stderr, /private/);
  }
});

test("CLI checks every item after multiple rejections", () => {
  const args = [
    "examples/batch.json",
    "--scenario",
    "batch",
    "--fail-on",
    "effects",
    "--fail-items",
    "5,17,32-34",
  ];
  const full = cli(...args, "--format", "json");
  assert.equal(full.status, 2);
  assert.deepEqual(JSON.parse(full.stdout).batch.failItems, [5, 17, 32, 33, 34]);
  assert.equal(cli(...args, "--retry-scope", "failed").status, 0);
  assert.equal(cli(...args, "--retries", "0").status, 2);
  assert.equal(cli(...args, "--fail-item", "5").status, 1);
  assert.equal(cli(file, "--fail-items", "3-4").status, 1);
  const res = cli(file, "--scenario", "batch", "--fail-items", "2,private-list");
  assert.equal(res.status, 1);
  assert.doesNotMatch(res.stderr, /private-list/);
});

test("the n8n CLI backup can supply both sides of a comparison", () => {
  const backup = "examples/batch-backup.json";
  const args = [
    backup,
    "--workflow-index",
    "1",
    "--compare",
    backup,
    "--candidate-index",
    "2",
    "--scenario",
    "batch",
    "--fail-items",
    "5,17,32-34",
    "--format",
    "json",
    "--fail-on",
    "effects",
  ];
  const res = cli(...args);
  assert.equal(res.status, 0);
  const data = JSON.parse(res.stdout);
  assert.equal(data.before.totals.effects, 95);
  assert.equal(data.after.totals.effects, 50);
  assert.equal(data.delta.duplicates, -45);
  assert.equal(data.delta.protected, 45);
  assert.doesNotMatch(res.stdout, /DemoBatch|DemoKeyed|mail\.example|Send receipts/);
});

test("ambiguous CLI selections and repeated flags fail without echoing user input", () => {
  const backup = "examples/batch-backup.json";
  assert.match(cli(backup).stderr, /--workflow-index/);
  assert.match(cli(file, "--compare", backup).stderr, /--candidate-index/);
  for (const args of [
    [backup, "--workflow-index", "0"],
    [backup, "--workflow-index", "3"],
    [backup, "--workflow-index", "1", "--workflow-index", "2"],
    [backup, "--workflow-index", "private-index"],
    [file, "--candidate-index", "1"],
    [file, "--scenario", "batch", "--fail-items", "1", "--fail-items", "2"],
  ]) {
    const res = cli(...args);
    assert.equal(res.status, 1);
    assert.equal(res.stdout, "");
    assert.doesNotMatch(res.stderr, /private-index|DemoBatch|DemoKeyed/);
  }
});

test("CLI keeps unknown effects distinct from missing and duplicate ones", () => {
  const args = [
    "examples/batch.json",
    "--scenario",
    "batch",
    "--items",
    "8",
    "--fail-item",
    "2",
    "--lost-items",
    "4",
    "--timeout-items",
    "6",
    "--retry-scope",
    "failed",
  ];
  const result = cli(...args, "--fail-on", "effects", "--format", "json");
  assert.equal(result.status, 2);
  const data = JSON.parse(result.stdout);
  assert.equal(data.batch.counts[5], null);
  assert.equal(data.batch.unresolved, 1);
  assert.equal(data.batch.missing, 0);
  assert.equal(cli(...args, "--fail-on", "duplicate").status, 0);
  assert.equal(
    cli(...args, "--lookup", "found", "--lookup-at", "2", "--fail-on", "effects").status,
    0,
  );
  assert.equal(
    cli(...args, "--lookup", "absent", "--lookup-at", "3", "--fail-on", "effects").status,
    0,
  );
  assert.match(cli(...args, "--format", "markdown").stdout, /MANUAL REVIEW/);
});

test("journal CLI supports a delayed decisive check without retrying an applied payment", () => {
  const r = cli(
    file,
    "--scenario",
    "unknown",
    "--age",
    "30",
    "--lookup",
    "found",
    "--lookup-at",
    "3",
    "--fail-on",
    "effects",
    "--format",
    "json",
  );
  assert.equal(r.status, 0);
  const data = JSON.parse(r.stdout);
  assert.equal(data.totals.retries, 0);
  assert.deepEqual(
    data.reconciliations[0].checks.map((c) => c.result),
    ["unknown", "unknown", "found"],
  );
});

test("misplaced and conflicting provider options fail closed", () => {
  for (const flags of [
    ["--lost-items", "4"],
    ["--scenario", "unknown", "--timeout-items", "6"],
    ["--scenario", "batch", "--lookup", "found"],
    ["--scenario", "batch", "--timeout-items", "1", "--lookup-at", "1"],
    ["--scenario", "batch", "--lost-items", "1", "--timeout-items", "1"],
    ["--scenario", "batch", "--timeout-items", "1", "--age", "30"],
    ["--scenario", "batch", "--lost-items", "private-number"],
    ["--scenario", "unknown", "--lookup-at", "4"],
    ["--scenario", "unknown", "--lookup-at", "2", "--lookup-at", "1"],
  ]) {
    const res = cli(file, ...flags);
    assert.equal(res.status, 1);
    assert.equal(res.stdout, "");
    assert.doesNotMatch(res.stderr, /private-number/);
  }
});

test("acceptance gate distinguishes duplicate effects from contained fault probes", () => {
  const args = ["examples/follow-up.json", "--scenario", "acceptance", "--fail-on", "effects"];
  const check = cli(...args, "--journal", "check", "--format", "json");
  assert.equal(check.status, 2);
  const a = JSON.parse(check.stdout).acceptance;
  assert.deepEqual(a.concurrent.statuses, [200, 200]);
  assert.equal(a.sequential.passed, true);
  assert.equal(a.concurrent.passed, false);
  const guarded = cli(...args, "--target", "Create booking", "--format", "markdown");
  assert.equal(guarded.status, 0);
  assert.match(guarded.stdout, /Effect acceptance test · PASS/);
  assert.match(guarded.stdout, /Concurrent · 200 \+ 202/);
  assert.match(guarded.stdout, /Error Trigger · alert only/);
  assert.match(guarded.stdout, /MANUAL REVIEW · retry blocked/);
  assert.doesNotMatch(guarded.stdout, /Create booking|Booking follow-up/);
});
test("acceptance CLI respects the chosen step and refuses incompatible overrides", () => {
  const args = ["examples/follow-up.json", "--scenario", "acceptance"];
  const res = cli(...args, "--target", "Update CRM", "--format", "json");
  assert.equal(res.status, 0);
  assert.equal(JSON.parse(res.stdout).acceptance.failure.index, 3);
  for (const flags of [
    ["--target", "New inquiry"],
    ["--retries", "1"],
    ["--lookup", "found"],
    ["--journal", "off"],
    ["--items", "2"],
  ])
    assert.equal(cli(...args, ...flags).status, 1);
});
test("a missing failure alert can regress even with unchanged concurrent totals", (t) => {
  const folder = mkdtempSync(join(tmpdir(), "flow-test-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = "examples/follow-up.json";
  const candidate = join(folder, "continued.json");
  const raw = JSON.parse(readFileSync(file, "utf8"));
  raw.nodes[2].onError = "continueRegularOutput";
  writeFileSync(candidate, JSON.stringify(raw));
  const args = ["--scenario", "acceptance", "--fail-on", "regression", "--format", "json"];
  const r = cli(file, "--compare", candidate, ...args);
  assert.equal(r.status, 2);
  const diff = JSON.parse(r.stdout);
  assert.equal(diff.delta.duplicates, 0);
  assert.equal(diff.delta.failures, 0);
  assert.equal(diff.after.acceptance.failure.errorTrigger, false);
  assert.equal(cli(candidate, "--compare", file, ...args).status, 0);
});
