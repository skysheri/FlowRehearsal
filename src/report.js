import { scenarios, outcomes } from "./simulate.js";
import { KINDS } from "./workflow.js";

// The report boundary deliberately excludes workflow objects, event values,
// original names, identifiers, connection URLs, parameters and credentials.
export function report(run) {
  const { mode, start, target, retries, totals, stats, log, findings, traversed } = run;
  return {
    mode,
    start,
    target,
    retries,
    totals,
    stats,
    log,
    findings,
    traversed,
    ...(run.batch ? { batch: run.batch } : {}),
    ...(run.recovery ? { recovery: run.recovery } : {}),
  };
}
export function serialize(result, format = "text") {
  const data = result.before
    ? {
        before: report(result.before),
        after: report(result.after),
        pairs: result.pairs,
        delta: result.delta,
      }
    : report(result);
  if (format === "json") return JSON.stringify(data, null, 2) + "\n";
  if (!["text", "markdown"].includes(format)) throw Error("Unknown report format.");
  const heading = format === "markdown" ? "## " : "";
  const lines = [
    heading + "FlowRehearsal · Offline simulation",
    "",
    "Estimated effects only. No workflow steps were executed.",
    "",
  ];
  for (const [label, run] of data.before
    ? [
        ["Baseline", data.before],
        ["Candidate", data.after],
      ]
    : [["Scenario", data]]) {
    lines.push(
      heading + label + " · " + scenarios[run.mode][0],
      "Entry #" +
        (run.start + 1) +
        (run.target === null
          ? ""
          : " · Target #" +
            (run.target + 1) +
            (run.recovery && run.retries === null
              ? ""
              : " · Retries " + (run.retries ?? "from workflow"))),
      "",
    );
    for (const [k, v] of Object.entries(run.totals)) lines.push("- " + k + " = " + v);
    if (run.batch) {
      const b = run.batch;
      lines.push(
        "",
        heading + "Batch checks · " + (b.passed ? "PASS" : "REVIEW"),
        "First pass · " +
          b.firstSucceeded +
          " / " +
          b.items +
          (b.failItems.length === 1 ? " completed · item " : " completed · items ") +
          b.failItems.join(", ") +
          " rejected (503)",
        "Retry scope · " + b.retryScope + " · " + b.retried + " items retried",
        "Final action · " + (run.totals.failures ? "failed" : "succeeded"),
        "Effects · " +
          run.totals.effects +
          " / " +
          b.items +
          " · " +
          run.totals.duplicates +
          " duplicates · " +
          b.missing +
          " missing",
      );
    }
    if (run.recovery) {
      const { journal, checks, responses, passed, lookup, age, timeout } = run.recovery;
      lines.push(
        "",
        heading + "Replay checks · " + (passed ? "PASS" : "REVIEW"),
        "Journal · " + journal,
      );
      if (lookup)
        lines.push(
          "Provider lookup · " + lookup + " · elapsed " + age + "s · timeout " + timeout + "s",
        );
      for (const row of checks)
        lines.push(
          "- #" +
            (row.index + 1) +
            " " +
            KINDS[row.kind] +
            " · " +
            row.count +
            " / " +
            row.expected +
            " · " +
            row.state +
            " · " +
            (row.pass ? "PASS" : "REVIEW") +
            (row.remaining === null ? "" : " · " + row.remaining + " retries left") +
            (row.attemptedAt === null ? "" : " · attempted at " + row.attemptedAt + "s"),
        );
      for (const r of responses)
        lines.push(
          "- Delivery " + r.delivery + " · " + (r.status ?? "No response") + " · " + r.message,
        );
    }
    lines.push("", heading + "Findings", "");
    if (!run.findings.length) lines.push("No risks detected within the model.");
    for (const f of run.findings)
      lines.push(
        "- [" +
          f.severity +
          "] " +
          (f.index === null ? "" : "#" + (f.index + 1) + " ") +
          f.title +
          ". " +
          f.detail +
          " " +
          f.tip,
      );
    lines.push("", heading + "Execution log", "");
    for (const l of run.log)
      lines.push(
        "- Event " +
          l.delivery +
          (l.item ? " / item " + l.item : "") +
          " / #" +
          (l.index + 1) +
          " " +
          KINDS[run.stats[l.index].kind] +
          " / attempt " +
          l.attempt +
          " / " +
          outcomes[l.outcome] +
          (l.effect ? " / " + (l.duplicate ? "duplicate" : "effect") : ""),
      );
    lines.push("");
  }
  if (data.delta) {
    lines.push(heading + "Change from baseline", "");
    for (const [k, v] of Object.entries(data.delta))
      lines.push("- " + k + " = " + (v > 0 ? "+" : "") + v);
  }
  return lines.join("\n") + "\n";
}
