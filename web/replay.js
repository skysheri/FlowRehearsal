import { icon, logo, escape as esc } from "./icons.js";
import { outcomes } from "../src/simulate.js";

export function replayPanel(run, flow) {
  const r = run.recovery;
  if (!r) return "";
  const channels = r.responses
    .map(
      ({ delivery, status, message }) =>
        `<span>Delivery ${delivery} <b>${status ?? "—"} ${esc(message)}</b></span>`,
    )
    .join("");
  const rows = r.checks
    .map((c) => {
      const n = flow.nodes[c.index];
      const unknown = c.state === "started" && (r.lookup === "unknown" || r.age < r.timeout);
      const last = run.log.findLast((l) => l.index === c.index);
      const desc = !last
        ? "Not reached"
        : last.duplicate
          ? "Duplicate effect"
          : last.outcome === "success"
            ? last.delivery === 2
              ? "Ran on replay"
              : "Completed once"
            : outcomes[last.outcome];
      return `<tr><td><button class="node-link" data-node="${c.index}">${logo(n, 18)}${esc(n.name)}</button></td>
      <td><span class="verdict ${c.pass ? "pass" : "review"}">${icon(c.pass ? "CircleCheck" : "TriangleAlert", 15)} ${unknown ? "?" : c.count} / ${c.expected}</span></td>
      <td>${esc(c.state)}</td><td>${esc(desc)}</td><td>${c.attemptedAt === null ? "—" : c.attemptedAt + " s"}</td><td>${c.remaining ?? "—"}</td></tr>`;
    })
    .join("");
  return `<section class="recovery" aria-label="Replay checks">
  <div class="recovery-title"><h2>${icon("ListChecks", 20)} Step journal</h2>
  <strong class="verdict ${r.passed ? "pass" : "review"}">${r.passed ? "Checks passed" : "Review needed"}</strong>
  ${run.mode === "concurrent" ? `<button class="btn" data-action="swapClaim">${icon("Repeat2", 16)} ${r.journal === "atomic" ? "Try separate check" : "Try atomic claim"}</button>` : ""}</div>
  <p>${r.journal === "atomic" ? "One conditional write claims each event and step." : "Two separate operations check for a row and then insert it."} ${run.mode === "unknown" ? "Reconcile before retrying with the same event and step key." : "Each step should produce exactly one effect."}</p>
  <div class="receipts">${channels}</div>
  <div class="table-wrap" tabindex="0" aria-label="Step results"><table><thead><tr><th>Step</th><th>Effects / target</th><th>State</th><th>Last decision</th><th>Attempted at</th><th>Retries left</th></tr></thead><tbody>${rows}</tbody></table></div>
  </section>`;
}

export function replayFields(draft, field, option) {
  const menu = (key, label, glyph, choices) =>
    field(
      key,
      label,
      choices.map(([v, name]) => option(v, name, draft[key])).join(""),
      icon(glyph, 18),
    );
  if (draft.mode === "replay" || draft.mode === "concurrent") {
    const choices = [
      ["atomic", "Atomic claim"],
      ["check", "Check then insert"],
    ];
    if (draft.mode === "replay") choices.unshift(["off", "No journal"]);
    return menu("journal", "Step journal", "ShieldCheck", choices);
  }
  if (draft.mode !== "unknown") return "";
  return (
    menu("lookup", "Provider lookup", "Search", [
      ["found", "Already applied"],
      ["absent", "Confirmed absent"],
      ["unknown", "Still unknown"],
    ]) +
    `<div class="times">${[
      ["age", "Elapsed (s)", 0],
      ["timeout", "Timeout (s)", 1],
    ]
      .map(
        ([k, label, min]) =>
          `<label class="field">${label}<input type="number" id="${k}" required min="${min}" max="86400" value="${draft[k]}"></label>`,
      )
      .join("")}</div>`
  );
}
