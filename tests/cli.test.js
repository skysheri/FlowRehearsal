import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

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
