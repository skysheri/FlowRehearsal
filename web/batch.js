import { icon, escape as esc } from "./icons.js";

export function batchFields(draft, field, option) {
  if (draft.mode !== "batch") return "";
  return (
    `<div class="times">
    <label class="field">Items<input type="number" id="items" required min="2" max="200" value="${draft.items}"></label>
    <label class="field">Rejected item<input type="number" id="failItem" required min="1" max="200" value="${draft.failItem}"></label>
  </div>` +
    field(
      "retryScope",
      "Retry scope",
      option("all", "Whole batch", draft.retryScope) +
        option("failed", "Rejected item only", draft.retryScope),
      icon("Repeat2", 18),
    )
  );
}

export function batchPanel(run, flow) {
  const b = run.batch;
  if (!b) return "";
  const t = run.totals;
  const cells = b.counts
    .map((count, i) => {
      const item = i + 1;
      const label = `Item ${item} · ${count} ${count === 1 ? "effect" : "effects"}${item === b.failItem ? " · rejected on first pass" : ""}`;
      return `<li class="effect-${count}" title="${label}" aria-label="${label}">#${item} <b>×${count}</b></li>`;
    })
    .join("");
  return `<section class="recovery batch" aria-label="Batch results">
    <div class="recovery-title">
      <h2>${icon("Layers", 20)} ${t.failures ? "Action failed" : "Action succeeded"}</h2>
      <strong class="verdict ${b.passed ? "pass" : "review"}">${icon(b.passed ? "CircleCheck" : "TriangleAlert", 16)}
        ${b.passed ? "One effect per item" : `${t.duplicates} ${t.duplicates === 1 ? "duplicate" : "duplicates"} · ${b.missing} missing`}</strong>
      <button class="btn" data-action="swapScope">${icon("Repeat2", 16)} ${!b.retried || b.retryScope === "all" ? "Retry rejected item only" : "Retry whole batch"}</button>
    </div>
    <p>Only <b>${esc(flow.nodes[run.target].name)}</b> is simulated. Item #${b.failItem} received a 503 before the action. ${b.keyed ? "Assumes the provider honors each item’s key." : ""}</p>
    <div class="receipts">
      <span>First pass <b>${b.firstSucceeded} / ${b.items}</b></span>
      <span>Items retried <b>${b.retried}</b></span>
      <span>Suppressed <b>${t.protected}</b></span>
      <span>Final effects <b>${t.effects} / ${b.items}</b></span>
    </div>
    <details ${b.items <= 50 ? "open" : ""}><summary>Effects per item</summary><ol>${cells}</ol></details>
  </section>`;
}
