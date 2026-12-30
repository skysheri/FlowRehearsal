import { icon, escape as esc } from "./icons.js";
import { mapPanel } from "./map.js";
import { simulate, scenarios } from "../src/simulate.js";

export const tour = { key: false, mode: "lost" };
let timer;
const cash = (value) => "$" + value.toFixed(2);
const story = {
  lost: [
    "One order.",
    "Two charges?",
    "The payment went through, but the reply got lost. See what happens when n8n retries an $84 payment.",
  ],
  replay: [
    "One order.",
    "Two webhooks?",
    "The store receives the same order twice. Which actions repeat even with a protected payment?",
  ],
  transient: [
    "First attempt",
    "rejected.",
    "The service rejects a payment before taking any money. A second attempt can finish the order.",
  ],
  outage: [
    "Payment service",
    "offline.",
    "Both attempts fail. Check which downstream steps never get a chance to run.",
  ],
  normal: [
    "One order.",
    "One charge.",
    "Start with a successful order, then switch the scenario to see where a duplicate can slip in.",
  ],
};
const demoData = (demos, sample) => {
  const model = demos[Number(tour.key)];
  return [model, simulate(model, { event: sample, mode: tour.mode, target: 1 })];
};
function receipt(n, price, state) {
  return `<div class="paper paper${n} ${state}"><div class="paper-title">${icon("CreditCard", 19)} <b>ORDER #1042</b></div>
    <div class="price">${cash(price)}</div>
    <span class="stamp">${state === "duplicate" ? "Duplicate" : state === "blocked" ? "Suppressed" : state === "failed" ? "Declined" : "Charged"}</span><div class="barcode"></div></div>`;
}
const badge = `<svg width="37" height="22" aria-hidden="true" viewBox="0 0 42 23" fill="none" stroke="currentColor" stroke-width="2.6"><path d="M7 16h6m6 0h3c6 0 3-11 9-11h3M20 16h13"/><circle cx="4.3" cy="16" r="3.1"/><circle cx="16" cy="16" r="3.1"/><circle cx="37" cy="5" r="3.1"/><circle cx="37" cy="16" r="3.1"/></svg>`;
function art(run, price) {
  const s = run.stats[1];
  const firstAttempt = run.log.find((l) => l.index === 1);
  return `<div class="art" aria-hidden="true"><div class="aura"></div><svg class="orbit" viewBox="0 0 520 230" fill="none"><path d="M-20 174C120 178 79 46 191 48S310 220 415 179 459 41 555 62" stroke="#afa4f7" stroke-width="2" stroke-dasharray="5 6"/><path d="m96 40 4-15 4 15 15 4-15 4-4 15-4-15-15-4Z" fill="#795dec"/><circle cx="75" cy="130" r="7" stroke="#8f80e8" fill="#fff" stroke-width="3"/><path d="m442 151 3-10 3 10 10 3-10 3-3 10-3-10-10-3Z" fill="#a69bf8"/><circle cx="462" cy="104" r="6" fill="#7663eb"/></svg>
 ${receipt(1, price, firstAttempt.effect ? "paid" : "failed")}${s.attempts > 1 ? receipt(2, price, s.duplicates ? "duplicate" : s.protected ? "blocked" : s.effects ? "paid" : "failed") : ""}
 </div>`;
}
function line(l, i, model, amount) {
  const name = model.nodes[l.index].name;
  if (l.index === 0)
    return l.delivery === 1 ? "Order #1042 received" : "Same webhook delivered again";
  if (l.outcome === "failed") return "Attempt " + l.attempt + " rejected before charge";
  if (l.outcome === "protected") return "The payment key prevented a second charge";
  if (l.outcome === "lost") return cash(amount) + " charged, response lost";
  if (l.index === 1) return cash(amount) + (l.duplicate ? " charged again" : " charged");
  return (
    { 2: "Order saved", 3: "Receipt sent", 4: "Team notified" }[l.index] +
    (l.duplicate ? " again" : "")
  );
}
export function tourPage(demos, sample) {
  const [model, run] = demoData(demos, sample),
    price = sample.body.total;
  const [first, second, body] = story[tour.mode],
    charges = run.stats[1].effects;
  const state = charges > 1 ? "extra" : charges === 1 ? "good" : "none";
  const note =
    charges > 1
      ? "$84 over the order total"
      : charges === 0
        ? "No payment completed"
        : run.stats[1].protected
          ? "Second charge prevented"
          : "Matches the order total";
  return `<div class="intro-demo">
 <div class="pitch"><div class="eyebrow">${badge} n8n <span></span> Interactive workflow demo</div>
 <h1>${first} <span>${tour.mode === "lost" && tour.key ? "One charge." : second}</span></h1>
 <p>${tour.mode === "lost" && tour.key ? "The same payment key travels with both requests. A service that honors it returns the first result on retry." : body}</p>
 <div class="calls"><button class="btn primary" data-action="playTour">${icon("Play", 17)} Play simulation</button><button class="btn" data-action="import">${icon("Upload", 17)} Import n8n JSON</button></div></div>
 ${art(run, price)}</div>
 <div class="workspace tour-body">
 <div class="theatre">${mapPanel(model).replace("Workflow map", "Order fulfillment")}
 <div class="playback"><button data-action="playTour" class="player" aria-label="Play simulation steps">${icon("Play")}</button>
 <div class="runner"><div class="stage" aria-live="polite">${run.log.length} steps · Select play to watch each attempt</div>
 <div class="segments">${run.log.map((l, i) => `<button data-seek="${i}" title="${esc(line(l, i, model, price))}" aria-label="Step ${i + 1}"></button>`).join("")}</div></div>
 <button data-action="tourLog" class="logs">${icon("List", 17)} Log</button></div></div>
 <aside class="card sandbox">
 <h2>${icon("SlidersHorizontal", 19)} Scenario</h2>
 <label class="field"><span class="select">${icon("Activity", 18)}<select id="demo-mode" aria-label="Demo scenario">${["lost", "replay", "transient", "outage", "normal"].map((k) => `<option value="${k}" ${k === tour.mode ? "selected" : ""}>${scenarios[k][0]}</option>`).join("")}</select>${icon("ChevronDown", 16)}</span></label>
 <button role="switch" aria-checked="${tour.key}" class="key-switch" data-action="toggleKey"><span>Use idempotency key</span><i></i></button>
 <p class="explain">${tour.key ? "Assume the service accepts the order ID as a stable payment key." : "Try it to see if the same order can be charged twice."}</p>
 <div class="balance ${state}"><div><small>Simulated total</small><span>${charges} ${charges === 1 ? "charge" : "charges"}</span></div><b>${cash(price * charges)}</b><p>${icon(state === "good" ? "CircleCheck" : "TriangleAlert", 16)}${note}</p></div>
 <button class="btn full" data-action="tourCompare">${icon("Columns2", 18)} Compare both versions</button>
 </aside>
 </div>
 <section class="follow"><div>${icon("ShieldCheck", 19)}<span>All effects are simulated. No live payments, emails or database writes.</span></div>
 <button data-action="details" class="link">How it works</button></section>
 <section class="replay-invite" id="follow-up"><div><h2>${icon("ListChecks", 20)} Two successful runs. Two bookings?</h2>
 <p>Count follow-ups, bookings and CRM updates. See when a failed or uncertain action needs attention.</p></div>
 <button class="btn primary" data-action="followUp">${icon("ListChecks", 18)} Test a booking</button></section>
 <section class="replay-invite"><div><h2>${icon("Split", 20)} What if two webhooks arrive together?</h2>
 <p>Race two deliveries of the sample order. Check each payment, order, receipt and notification.</p></div>
 <button class="btn primary" data-action="race">${icon("ListChecks", 18)} Test concurrent webhooks</button></section>
 <section class="replay-invite"><div><h2>${icon("Layers", 20)} One rejected receipt out of 50</h2>
 <p>Retry just item #33, then try five rejections and count the duplicate receipts.</p></div>
 <button class="btn" data-action="batchExample">${icon("Repeat2", 18)} Test batch retries</button></section>
 <section class="replay-invite"><div><h2>${icon("Clock",20)} Eight receipts. One uncertain result.</h2>
 <p>Separate a rejection, a lost reply and a timeout. Decide which receipts to retry.</p></div>
 <button class="btn primary" data-action="tryMixed">${icon("Search",18)} Try mixed failures</button></section>
 <div class="next"><h2>Explore your own n8n workflow</h2><p>Open the simulator to test failures, follow branches and export a report with names removed. Your JSON stays in this tab.</p><div class="calls"><button class="btn" data-action="simulator">${icon("Workflow")} Open simulator</button><a class="btn" href="https://github.com/skysheri/FlowRehearsal/releases/latest/download/FlowRehearsal-offline.html" rel="noreferrer">${icon("Download")} Offline app</a></div>
 <div class="demo-links"><button class="link" data-action="shareDemo">Copy example link</button><a class="link" href="https://github.com/skysheri/FlowRehearsal/issues" rel="noreferrer">Give feedback on GitHub</a></div></div>`;
}
export function halt() {
  clearInterval(timer);
  timer = null;
}
export function connectTour(demos, sample, helpers) {
  const [model, run] = demoData(demos, sample);
  const root = document.querySelector(".tour-body");
  const player = root.querySelector(".player"),
    top = document.querySelector(".pitch .primary");
  const segments = [...root.querySelectorAll("[data-seek]")];
  const markers = () => root.querySelectorAll(".step");
  let cursor = -1;
  const stop = () => {
    halt();
    player.innerHTML = icon("Play");
    player.setAttribute("aria-label", "Play simulation steps");
    top.innerHTML =
      icon("Play") +
      (cursor === run.log.length - 1
        ? " Replay simulation"
        : cursor < 0
          ? " Play simulation"
          : " Resume simulation");
  };
  function show(i) {
    cursor = i;
    const l = run.log[i];
    markers().forEach((b) => {
      const idx = Number(b.dataset.node);
      b.classList.toggle("tour-current", idx === l.index);
      b.classList.toggle("tour-later", !run.log.slice(0, i + 1).some((item) => item.index === idx));
    });
    segments.forEach((s, j) => s.classList.toggle("passed", j <= i));
    const stage = root.querySelector(".stage");
    stage.textContent =
      i + 1 + " / " + run.log.length + "  ·  " + line(l, i, model, sample.body.total);
    if (cursor === run.log.length - 1) stop();
  }
  const play = () => {
    if (timer) {
      stop();
      return;
    }
    if (cursor === run.log.length - 1) cursor = -1;
    top.innerHTML = icon("Pause") + " Pause simulation";
    player.innerHTML = icon("Pause");
    player.setAttribute("aria-label", "Pause simulation");
    timer = setInterval(() => show(cursor + 1), 1350);
    show(cursor + 1);
  };
  top.onclick = player.onclick = play;
  segments.forEach(
    (s, i) =>
      (s.onclick = () => {
        show(i);
        stop();
      }),
  );
  root.querySelector("#demo-mode").onchange = (e) => {
    tour.mode = e.target.value;
    helpers.render();
  };
  root.querySelector(".key-switch").onclick = () => {
    tour.key = !tour.key;
    helpers.render();
    document.querySelector(".key-switch").focus({ preventScroll: true });
  };
  root.querySelector(".full").onclick = () => helpers.compare(tour.mode);
  root.querySelector(".logs").onclick = () => {
    stop();
    helpers.modal("Simulated execution log", helpers.trace(run.log, model));
  };
  return { model, run, stop };
}
