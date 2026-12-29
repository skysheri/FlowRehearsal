import { icon, escape as esc } from "./icons.js";
import { lookupFields, providerPanel } from "./checks.js";

export function batchFields(draft, field, option) {
  if (draft.mode !== "batch") return "";
  const input = (id, title, value) =>
    `<label class="field">${title}<input type="text" id="${id}" maxlength="1200" autocomplete="off" spellcheck="false" aria-describedby="range-help" value="${esc(value ?? "")}"></label>`;
  return (
    `<div class="times batch-input">
    <label class="field">Items<input type="number" id="items" required min="2" max="200" value="${draft.items}"></label>
    ${input("failItem", "Rejected items", draft.failItems)}
    </div><small id="range-help">Enter item numbers or ranges, e.g. 2,5-7.</small>
    <details class="batch-extra" ${draft.lostItems || draft.timeoutItems ? "open" : ""}>
      <summary>Lost replies &amp; timeouts</summary>
      <div class="times">${input("lostItems", "Lost replies", draft.lostItems)}${input("timeoutItems", "Timeouts", draft.timeoutItems)}</div>
      ${lookupFields(draft, field, option)}
    </details>` +
    field(
      "retryScope",
      "Retry scope",
      option("all", "Whole batch", draft.retryScope) +
        option("failed", "Confirmed gaps only", draft.retryScope),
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
  const mixed = !!(b.timeoutItems.length || b.lostItems.length);
  const rejection = b.failItems.length
    ? `${b.failItems.length === 1 ? "Item" : "Items"} ${summarizeItems(b.failItems)} received a 503 before the action.`
    : "";
  const loss = b.lostItems.length
    ? `Lost replies after completion · ${summarizeItems(b.lostItems)}.`
    : "";
  const timeout = b.timeoutItems.length ? `Timed out · ${summarizeItems(b.timeoutItems)}.` : "";
  const unknown = b.unresolved ? ` · ${b.unresolved} unknown` : "";
  const retryLabel = mixed
    ? "Retry confirmed gaps only"
    : b.failItems.length === 1
      ? "Retry rejected item only"
      : "Retry rejected items only";
  const held = b.held
    ? "Whole batch held"
    : b.unresolved
      ? "Needs review"
      : t.failures
        ? "Action failed"
        : "Action succeeded";
  const items = new Map();
  for (const [type, ids] of [
    ["rejected", b.failItems],
    ["lost reply", b.lostItems],
    ["timeout", b.timeoutItems],
  ])
    for (const i of ids) items.set(i, type);
  const cells = b.counts
    .map((count, i) => {
      const item = i + 1,
        fault = items.get(item);
      const label = `Item ${item} · ${count === null ? "unknown" : count === 1 ? "1 effect" : count + " effects"}${fault ? " · " + fault + " on first pass" : ""}`;
      return `<li class="effect-${count}${fault ? " rejected" : ""}" title="${label}" aria-label="${label}">#${item} <b>${count === null ? "?" : "×" + count}</b></li>`;
    })
    .join("");
  const tryMixed =
    !mixed && b.items === 50
      ? '<button class="link many" data-action="tryMixed">Try mixed failures · 8 items</button>'
      : "";
  const tryMany =
    !mixed && b.items === 50 && b.failItem === 33
      ? '<button class="link many" data-action="tryMany">Try five rejections · #5, #17, #32–34</button>'
      : "";
  return `<section class="recovery batch" aria-label="Batch results">
    <div class="recovery-title">
      <h2>${icon("Layers", 20)} ${held}</h2>
      <strong class="verdict ${b.passed ? "pass" : "review"}">${icon(b.passed ? "CircleCheck" : "TriangleAlert", 16)}
       ${b.passed ? "One effect per item" : `${t.duplicates} ${t.duplicates === 1 ? "duplicate" : "duplicates"} · ${b.missing} missing${unknown}`}</strong>
      <button class="btn" data-action="swapScope">${icon("Repeat2", 16)} ${b.retryScope === "all" || (!b.retried && !mixed) ? retryLabel : mixed ? "Try whole batch" : "Retry whole batch"}</button>
    </div>
    <p>Only <b>${esc(flow.nodes[run.target].name)}</b> is simulated. ${rejection} ${loss} ${timeout} ${b.keyed ? "Assumes the provider honors each item’s key." : ""}</p>
    <div class="receipts">
      <span>${mixed ? "First pass OK" : "First pass"} <b>${b.firstSucceeded} / ${b.items}</b></span>
      <span>Rejected <b>${b.failItems.length}</b></span>
      <span>Items retried <b>${b.retried}</b></span>
      <span>Suppressed <b>${t.protected}</b></span>
      <span>${b.unresolved ? "Known effects" : "Final effects"} <b>${t.effects} / ${b.items}</b></span>
    </div>
    ${providerPanel(run)}
    ${
      b.timeoutItems.length
        ? `<div class="check-alternatives">
      ${b.unresolved ? '<button class="btn" data-action="tryFound">Try a late confirmation</button><button class="btn" data-action="tryAbsent">Try confirmed absence</button>' : '<button class="btn" data-action="tryUnclear">Try three unknown results</button>'}
    </div>`
        : ""
    }
    ${tryMany}${tryMixed}
    <details ${b.items <= 50 ? "open" : ""}><summary>Effects per item · outlines mark first-pass problems</summary><ol>${cells}</ol></details>
  </section>`;
}
