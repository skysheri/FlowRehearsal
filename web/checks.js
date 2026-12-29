import { icon } from "./icons.js";
import { lookupLabels } from "../src/reconcile.js";

export function providerPanel(run) {
  const rows = run.reconciliations;
  if (!rows?.length) return "";
  const work = rows
    .map((row) => {
      const label = row.item === null ? `Step #${row.index + 1}` : `Item #${row.item}`;
      const timeline = row.checks
        .map((check) => `<span><b>${check.at}s</b> ${lookupLabels[check.result]}</span>`)
        .join("");
      const manual = row.decision === "manual";
      const result = manual
        ? "Manual review · retry blocked"
        : row.decision === "found"
          ? "Confirmed complete"
          : "Confirmed gap";
      return `<div class="check-row"><strong>${label}</strong>
      <div class="checks-timeline">${timeline}</div>
      <span class="verdict ${manual ? "review" : "pass"}">${icon(manual ? "TriangleAlert" : "CircleCheck", 15)} ${result}</span></div>`;
    })
    .join("");
  return `<section class="checks-box" aria-label="Provider checks">
    <h3>${icon("Search", 16)} Provider checks <small>Simulated time</small></h3>
    <div class="checks-list" tabindex="0">${work}</div>
    ${rows.some((r) => r.decision === "manual") ? "<p>Review the provider record before retrying. Export the report for synthetic references and lookup history.</p>" : ""}
  </section>`;
}

export function lookupFields(draft, field, option) {
  const label = draft.mode === "batch" ? "Timeout result" : "Provider lookup";
  const choices = [
    ["found", "Already applied"],
    ["absent", "Confirmed absent"],
    ["unknown", "Still unknown"],
  ];
  return (
    field(
      "lookup",
      label,
      choices.map(([value, text]) => option(value, text, draft.lookup)).join(""),
      icon("Search", 18),
    ) +
    (draft.lookup === "unknown"
      ? '<small class="checks-hint">Three inconclusive checks lead to manual review.</small>'
      : field(
          "lookupAt",
          "Decisive check",
          [1, 2, 3].map((n) => option(n, "Check " + n, draft.lookupAt)).join(""),
          icon("Clock", 18),
        ))
  );
}
