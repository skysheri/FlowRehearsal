import { icon, logo, escape as esc } from "./icons.js";
import { providerPanel } from "./checks.js";

function verdict(ok, text) {
  return `<span class="verdict ${ok ? "pass" : "review"}">${icon(ok ? "CircleCheck" : "TriangleAlert", 15)} ${text}</span>`;
}

export function acceptancePanel(run, flow) {
  const a = run.acceptance;
  if (!a) return "";
  const count = (n, total) => verdict(n === total, `${n} / ${total}`);
  const rows = a.steps
    .map((s) => {
      const step = flow.nodes[s.index];
      return `<tr><td><button class="node-link" data-node="${s.index}">${logo(step, 18)}${esc(step.name)}</button></td>
        <td data-label="Sequential">${count(s.sequential, s.expected)}</td><td data-label="Concurrent">${count(s.concurrent, s.expected)}</td>
        <td data-label="Outage">${s.failure}</td><td data-label="Lost reply">${s.unknown}</td></tr>`;
    })
    .join("");
  const cases = [
    ["Sequential", a.sequential],
    ["Concurrent", a.concurrent],
  ];
  const receipts = cases
    .map(
      ([label, delivery]) =>
        `<div>${label} <strong>${delivery.statuses.join(" + ")}</strong>${verdict(delivery.passed, delivery.passed ? "Pass" : "Review")}</div>`,
    )
    .join("");
  const preview = (title, record, action) => `<article>
      <h3>${title}</h3>
      <p>Run ${record.executionRef} · ${record.eventRef} · #${record.index + 1} ${esc(flow.nodes[record.index].name)}</p>
      <strong>${record.state} · ${action}</strong>
      <p>${record.attempts} attempt · ${record.retries} retries · no replay by observer</p>
    </article>`;
  return `<section class="recovery acceptance" aria-label="Effect acceptance test">
      <div class="recovery-title"><h2>${icon("ListChecks", 20)} Effect acceptance test</h2>
      ${verdict(a.passed, a.passed ? "Checks passed" : "Review needed")}
      <button class="btn" data-action="swapClaim">${icon("Repeat2", 16)} ${a.journal === "atomic" ? "Try separate check" : "Try atomic claim"}</button></div>
      <p>Each delivery test starts fresh. Expect one effect per step. ${a.journal === "atomic" ? "One worker claims the event and the other stops." : "Both workers can read an empty journal. Two 200 replies can hide duplicates."}</p>
      <div class="case-status">${receipts}</div>
      <div class="table-wrap" tabindex="0" aria-label="Effects and incident states"><table>
      <thead><tr><th>Step</th><th>Sequential</th><th>Concurrent</th><th>Outage</th><th>Lost reply</th></tr></thead><tbody>${rows}</tbody></table></div>
      <h3 class="incident-title">Incident previews · ${esc(flow.name)}</h3>
      <p>Two separate fault tests. IDs are synthetic. No alerts are sent. Successful duplicates do not activate an Error Trigger.</p>
      <div class="incidents">
      ${preview("Outage", a.failure, a.failure.errorTrigger ? "Error Trigger · alert only" : "Continued · no Error Trigger")}
      ${preview("Lost reply", a.unknown, "Manual review · retry blocked")}
      </div>
      ${providerPanel(run)}
      <p>The checks assess how the workflow handles faults. The unknown action still needs human review. The map, totals and execution log show concurrent delivery.</p>
    </section>`;
}
