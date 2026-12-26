import { icon, escape as esc } from "./icons.js";

export function batchFields(draft, field, option) {
  if (draft.mode !== "batch") return "";
  return (
    `<div class="times batch-input">
    <label class="field">Items<input type="number" id="items" required min="2" max="200" value="${draft.items}"></label>
    <label class="field">Rejected items<input type="text" id="failItem" required maxlength="1200" autocomplete="off" spellcheck="false" aria-describedby="range-help" value="${esc(draft.failItems)}"></label>
  </div><small id="range-help">Enter item numbers or ranges, e.g. 2,5-7.</small>` +
    field(
      "retryScope",
      "Retry scope",
      option("all", "Whole batch", draft.retryScope) +
        option("failed", "Rejected items only", draft.retryScope),
      icon("Repeat2", 18),
    )
  );
}

function summarizeItems(ids) {
  const ranges = [];
  for (let i = 0; i < ids.length; i++) {
    const first = ids[i];
    while (ids[i + 1] === ids[i] + 1) i++;
    ranges.push(first === ids[i] ? "#" + first : "#" + first + "–" + ids[i]);
  }
  return ranges.join(", ");
}

export function batchPanel(run, flow) {
  const b = run.batch;
  if (!b) return "";
  const t = run.totals;
  const rejected = new Set(b.failItems);
  const multiple = rejected.size > 1;
  const subject = multiple ? "Items" : "Item";
  const retryLabel = multiple ? "Retry rejected items only" : "Retry rejected item only";
  const ids = summarizeItems(b.failItems);
  const cells = b.counts
    .map((count, i) => {
      const item = i + 1;
      const label = `Item ${item} · ${count} ${count === 1 ? "effect" : "effects"}${rejected.has(item) ? " · rejected on first pass" : ""}`;
      return `<li class="effect-${count}${rejected.has(item) ? " rejected" : ""}" title="${label}" aria-label="${label}">#${item} <b>×${count}</b></li>`;
    })
    .join("");
  return `<section class="recovery batch" aria-label="Batch results">
    <div class="recovery-title">
      <h2>${icon("Layers", 20)} ${t.failures ? "Action failed" : "Action succeeded"}</h2>
      <strong class="verdict ${b.passed ? "pass" : "review"}">${icon(b.passed ? "CircleCheck" : "TriangleAlert", 16)}
        ${b.passed ? "One effect per item" : `${t.duplicates} ${t.duplicates === 1 ? "duplicate" : "duplicates"} · ${b.missing} missing`}</strong>
      <button class="btn" data-action="swapScope">${icon("Repeat2", 16)} ${!b.retried || b.retryScope === "all" ? retryLabel : "Retry whole batch"}</button>
    </div>
    <p>Only <b>${esc(flow.nodes[run.target].name)}</b> is simulated. ${subject} ${ids} received a 503 before the action. ${b.keyed ? "Assumes the provider honors each item’s key." : ""}</p>
    <div class="receipts">
      <span>First pass <b>${b.firstSucceeded} / ${b.items}</b></span>
      <span>Rejected <b>${rejected.size}</b></span>
      <span>Items retried <b>${b.retried}</b></span>
      <span>Suppressed <b>${t.protected}</b></span>
      <span>Final effects <b>${t.effects} / ${b.items}</b></span>
    </div>
    ${b.items === 50 && b.failItem === 33 ? '<button class="link many" data-action="tryMany">Try five rejections · #5, #17, #32–34</button>' : ""}
    <details ${b.items <= 50 ? "open" : ""}><summary>Effects per item · outlined items failed on the first pass</summary><ol>${cells}</ol></details>
  </section>`;
}
