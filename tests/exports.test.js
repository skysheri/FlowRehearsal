import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { prepare, selectWorkflow, workflowList } from "../src/workflow.js";
import { simulate } from "../src/simulate.js";
import { serialize } from "../src/report.js";

const read = (file) => JSON.parse(readFileSync("examples/" + file + ".json", "utf8"));
const backup = read("batch-backup");

test("n8n 2.50.20 object, singleton and selected backup entry give identical graphs and effects", () => {
  for (const [index, name] of ["batch", "batch-keyed"].entries()) {
    const expected = prepare(read(name));
    const selected = selectWorkflow(backup, index + 1);
    for (const input of [selected, [selected]]) {
      const imported = prepare(input);
      assert.deepEqual(imported, expected);
      const run = simulate(imported, { mode: "batch", failItems: "5,17,32-34" });
      assert.equal(run.totals.effects, index === 0 ? 95 : 50);
      assert.equal(run.batch.passed, index === 1);
    }
  }
});

test("invalid backups and missing or out-of-range indices cannot select a different graph", () => {
  for (const input of [
    [],
    [{}],
    [null],
    [[backup[0]]],
    [backup[0], null],
    Array(1001).fill(backup[0]),
  ])
    assert.throws(() => workflowList(input));
  assert.throws(() => prepare(backup), /Multiple workflows/);
  for (const index of [0, 1.1, 3, "1", null])
    assert.throws(() => selectWorkflow(backup, index), /index/);
  assert.throws(() => selectWorkflow(backup[0], 2), /index/);
});

test("identical names are disambiguated by position and backup metadata never enters the report", () => {
  const entries = structuredClone(backup);
  for (const e of entries) {
    e.name = "private-workflow";
    e.shared = [{ projectId: "private-project" }];
    e.pinData = { test: "private-output" };
    e.nodes[0].credentials = { sample: { name: "private-credential" } };
  }
  const graph = prepare(selectWorkflow(entries, 2));
  const result = simulate(graph, { mode: "batch" });
  assert.equal(result.batch.passed, true);
  for (const format of ["text", "json", "markdown"])
    assert.doesNotMatch(serialize(result, format), /private-|DemoKeyed|Send receipts/);
});
