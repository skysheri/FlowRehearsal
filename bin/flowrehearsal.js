#!/usr/bin/env node
import { parseArgs } from "node:util";
import { statSync, readFileSync } from "node:fs";
import { parseJSON, prepare, MAX_BYTES } from "../src/workflow.js";
import { simulate, compare } from "../src/simulate.js";
import { serialize } from "../src/report.js";

const help = `FlowRehearsal · offline n8n workflow simulation

  node bin/flowrehearsal.js workflow.json [options]

  --scenario normal|replay|lost|transient|outage  (default normal)
  --target NAME     Service step for an injected fault (default first)
  --start NAME      Entry point (default first enabled trigger)
  --retries 0..4    Override the target's retry count
  --event FILE      Test event as a JSON object
  --compare FILE    Rehearse a second workflow with the same scenario
  --format text|json|markdown
  --fail-on duplicate|warning|regression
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
  const keys = ["scenario", "target", "start", "retries", "event", "compare", "format", "fail-on"];
  let parsed;
  try {
    parsed = parseArgs({
      allowPositionals: true,
      options: {
        help: { type: "boolean", short: "h" },
        ...Object.fromEntries(keys.map((k) => [k, { type: "string" }])),
      },
    });
  } catch {
    throw Error("Invalid option. See --help.");
  }
  const { values: v, positionals } = parsed;
  if (v.help) return process.stdout.write(help);
  if (positionals.length !== 1) throw Error("Provide one workflow file. See --help.");
  const policy = v["fail-on"];
  if (policy !== undefined && !["duplicate", "warning", "regression"].includes(policy))
    throw Error("Invalid policy.");
  if (policy === "regression" && !v.compare) throw Error("Regression checks require --compare.");
  if (v.retries !== undefined && !/^[0-4]$/.test(v.retries)) throw Error("Expected 0 to 4 retries.");
  const flow = prepare(read(positionals[0]));
  const options = {
    mode: v.scenario,
    start: select(flow, v.start),
    target: select(flow, v.target),
    retries: v.retries === undefined ? null : Number(v.retries),
    event: v.event ? read(v.event) : {},
  };
  const result = v.compare ? compare(flow, prepare(read(v.compare)), options) : simulate(flow, options);
  process.stdout.write(serialize(result, v.format));
  const checked = result.after ?? result;
  if (
    (policy === "duplicate" && checked.totals.duplicates) ||
    (policy === "warning" && checked.findings.some((f) => f.severity !== "info")) ||
    (policy === "regression" && (result.delta.duplicates > 0 || result.delta.failures > 0))
  )
    process.exitCode = 2;
}
try {
  main();
} catch (err) {
  process.stderr.write("FlowRehearsal: " + err.message + "\n");
  process.exitCode = 1;
}
