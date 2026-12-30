#!/usr/bin/env node
import { parseArgs } from "node:util";
import { statSync, readFileSync } from "node:fs";
import { parseJSON, prepare, selectWorkflow, MAX_BYTES } from "../src/workflow.js";
import { simulate, compare } from "../src/simulate.js";
import { isRecovery } from "../src/recovery.js";
import { serialize } from "../src/report.js";

const help = `FlowRehearsal · offline n8n workflow simulation

  node bin/flowrehearsal.js workflow.json [options]

  --scenario normal|replay|lost|transient|outage|concurrent|resume|unknown|changed|batch|acceptance  (default normal)
  --target NAME     Fault target or replay checkpoint (resume defaults to first write)
  --scenario acceptance   Test both delivery orders and failure handling at --target
  --items 2..200    Synthetic items for batch (default 50)
  --fail-item N     One-based item rejected on the first pass (default 33 or last)
  --fail-items LIST  Multiple rejected items, e.g. 5,17,32-34 (instead of --fail-item)
  --lost-items LIST  Completed items with lost replies, e.g. 4,7-8
  --timeout-items LIST   Timed out items requiring status checks
  --retry-scope all|failed   Retry the whole batch or confirmed gaps only (default all)
  --journal atomic|check   Claim strategy for replay checks (default atomic)
  --lookup found|absent|unknown   Status for batch timeouts (default unknown) or unconfirmed action (default found)
  --lookup-at 1..3   Decisive check for found or absent (batch default 2, unconfirmed action 1)
  --age SECONDS      Time since the unconfirmed attempt (default 60)
  --timeout SECONDS  Provider timeout (default 30)
  --replay-payload FILE   Replacement write at the changed checkpoint
  --start NAME      Entry point (default first enabled trigger)
  --retries 0..4    Override the target's retry count
  --event FILE      Test event as a JSON object
  --compare FILE    Rehearse a second workflow with the same scenario
  --workflow-index N  One-based selection in a multi-workflow n8n CLI export
  --candidate-index N  One-based selection in the --compare file
  --format text|json|markdown
  --fail-on duplicate|warning|regression|effects
  --help

Exit codes: 0 completed, 1 invalid input, 2 policy failed.
Reports omit user-supplied names and values. Node numbers in text start at 1.
`;
function read(file) {
  try {
    const stat = statSync(file);
    if (!stat.isFile() || stat.size > MAX_BYTES) throw Error();
    return parseJSON(readFileSync(file, "utf8"));
  } catch {
    throw Error("Expected a readable JSON file up to 4 MiB.");
  }
}
function select(flow, name) {
  if (name === undefined) return undefined;
  const node = flow.nodes.find((n) => n.name === name);
  if (!node) throw Error("No matching node. Use an exact node name.");
  return node.index;
}
function main() {
  const keys = [
    "scenario",
    "target",
    "start",
    "retries",
    "event",
    "compare",
    "workflow-index",
    "candidate-index",
    "format",
    "fail-on",
    "journal",
    "lookup",
    "age",
    "timeout",
    "replay-payload",
    "items",
    "fail-item",
    "fail-items",
    "lost-items",
    "timeout-items",
    "lookup-at",
    "retry-scope",
  ];
  let parsed;
  try {
    parsed = parseArgs({
      allowPositionals: true,
      tokens: true,
      options: {
        help: { type: "boolean", short: "h" },
        ...Object.fromEntries(keys.map((k) => [k, { type: "string" }])),
      },
    });
  } catch {
    throw Error("Invalid option. See --help.");
  }
  const { values: v, positionals } = parsed;
  for (const name of [
    "fail-item",
    "fail-items",
    "lost-items",
    "timeout-items",
    "lookup",
    "lookup-at",
    "workflow-index",
    "candidate-index",
  ])
    if (parsed.tokens.filter((t) => t.kind === "option" && t.name === name).length > 1)
      throw Error("Specify --" + name + " only once.");
  if (v.help) return process.stdout.write(help);
  if (positionals.length !== 1) throw Error("Provide one workflow file. See --help.");
  const policy = v["fail-on"];
  if (policy !== undefined && !["duplicate", "warning", "regression", "effects"].includes(policy))
    throw Error("Invalid policy.");
  if (policy === "regression" && !v.compare) throw Error("Regression checks require --compare.");
  if (v.retries !== undefined && !/^[0-4]$/.test(v.retries))
    throw Error("Expected 0 to 4 retries.");
  const recovery =
    v.scenario === "acceptance" ||
    isRecovery(v.scenario) ||
    (v.scenario === "replay" && v.journal !== undefined);
  if (v.journal !== undefined && (!recovery || !["check", "atomic"].includes(v.journal)))
    throw Error("Choose check or atomic with a replay scenario.");
  const batch = v.scenario === "batch";
  if (
    !batch &&
    [
      v.items,
      v["fail-item"],
      v["fail-items"],
      v["lost-items"],
      v["timeout-items"],
      v["retry-scope"],
    ].some((x) => x !== undefined)
  )
    throw Error("Batch options require the batch scenario.");
  if (policy === "effects" && !recovery && !batch)
    throw Error(
      "Effect checks require a replay scenario with a journal, an acceptance test or a batch.",
    );
  function itemNumber(value) {
    if (value === undefined) return undefined;
    if (!/^\d+$/.test(value)) throw Error("Use whole numbers for batch items.");
    return Number(value);
  }
  if (v["replay-payload"] !== undefined && v.scenario !== "changed")
    throw Error("A second write requires the changed scenario.");
  if (v.scenario !== "unknown" && [v.age, v.timeout].some((x) => x !== undefined))
    throw Error("Elapsed time and provider timeout require the unknown scenario.");
  if (
    v.scenario !== "unknown" &&
    v["timeout-items"] === undefined &&
    (v.lookup !== undefined || v["lookup-at"] !== undefined)
  )
    throw Error("A provider lookup requires an unconfirmed action or timed out items.");
  if (
    v["lookup-at"] !== undefined &&
    (!/^[1-3]$/.test(v["lookup-at"]) || (v.lookup ?? (batch ? "unknown" : "found")) === "unknown")
  )
    throw Error("Choose check 1, 2 or 3 with a decisive provider lookup.");
  if (recovery && v.retries !== undefined && v.scenario !== "unknown")
    throw Error("Only an unknown action can retry during replay checks.");
  if (["replay", "concurrent"].includes(v.scenario) && v.target !== undefined)
    throw Error("This scenario applies to the whole workflow.");
  function seconds(value) {
    if (value === undefined) return undefined;
    if (!/^\d+$/.test(value)) throw Error("Use whole seconds.");
    return Number(value);
  }
  if (v["candidate-index"] !== undefined && !v.compare)
    throw Error("A candidate index requires --compare.");
  function loadExport(file, flag) {
    const raw = read(file);
    const value = v[flag];
    if (value === undefined && Array.isArray(raw) && raw.length > 1)
      throw Error("Multiple workflows found. Choose one with --" + flag + " (starting at 1).");
    if (value !== undefined && !/^[1-9]\d*$/.test(value))
      throw Error("Use a positive whole number for --" + flag + ".");
    return prepare(selectWorkflow(raw, value === undefined ? undefined : Number(value)));
  }
  const flow = loadExport(positionals[0], "workflow-index");
  const options = {
    mode: v.scenario,
    items: itemNumber(v.items),
    failItem: itemNumber(v["fail-item"]),
    failItems: v["fail-items"],
    lostItems: v["lost-items"],
    timeoutItems: v["timeout-items"],
    lookupAt: v["lookup-at"] === undefined ? undefined : Number(v["lookup-at"]),
    retryScope: v["retry-scope"],
    journal: v.journal,
    lookup: v.lookup,
    age: seconds(v.age),
    timeout: seconds(v.timeout),
    replayPayload: v["replay-payload"] !== undefined ? read(v["replay-payload"]) : undefined,
    start: select(flow, v.start),
    target: select(flow, v.target),
    retries: v.retries === undefined ? null : Number(v.retries),
    event: v.event ? read(v.event) : {},
  };
  const result = v.compare
    ? compare(flow, loadExport(v.compare, "candidate-index"), options)
    : simulate(flow, options);
  process.stdout.write(serialize(result, v.format));
  const checked = result.after ?? result;
  if (
    (policy === "effects" && !(checked.acceptance ?? checked.batch ?? checked.recovery).passed) ||
    (policy === "duplicate" && checked.totals.duplicates) ||
    (policy === "warning" && checked.findings.some((f) => f.severity !== "info")) ||
    (policy === "regression" &&
      (result.delta.duplicates > 0 ||
        result.delta.failures > 0 ||
        (result.before.acceptance?.passed && !checked.acceptance.passed)))
  )
    process.exitCode = 2;
}
try {
  main();
} catch (err) {
  process.stderr.write("FlowRehearsal: " + err.message + "\n");
  process.exitCode = 1;
}
