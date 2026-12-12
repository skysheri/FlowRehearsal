import { prepare, parseJSON, KINDS, MAX_BYTES, isObject } from "../src/workflow.js";
import { simulate, compare, scenarios, targets, injects, outcomes } from "../src/simulate.js";
import { serialize } from "../src/report.js";
import { icon, logo, service, escape as esc } from "./icons.js";
import { bindMap, mapPanel, releaseMap } from "./map.js";
import mark from "./mark.svg";
import order from "../examples/order.json";
import keyed from "../examples/order-keyed.json";
import approval from "../examples/approval.json";
import sample from "../examples/event.json";

const $ = (q) => document.querySelector(q);
const app = $("#app"),
  dialog = $("#dialog"),
  file = $("#file");
const demos = [order, keyed, approval].map(prepare);
const scenarioIcon = {
  normal: "CircleCheck",
  lost: "CloudOff",
  transient: "Clock",
  outage: "CircleX",
  replay: "Copy",
};
const nav = {
  simulator: ["Workflow", "Simulator"],
  compare: ["Columns2", "Compare"],
  history: ["History", "History"],
};
const logbook = [];
let flow,
  candidate,
  options,
  draft,
  result,
  page = "simulator",
  tab = "overview",
  runID = 0,
  sequence = 0,
  comparison,
  uploadMode,
  toastTimer;

function button(action, label, svg, style = "btn") {
  return `<button data-action="${action}" class="${style}">${svg ? icon(svg) : ""}${label}</button>`;
}
const pill = (value) => `<span class="pill">${value}</span>`;
const option = (value, label, selected, disabled = false) =>
  `<option value="${value}" ${value === selected ? "selected" : ""} ${disabled ? "disabled" : ""}>${esc(label)}</option>`;
const nodeNames = (pool, selected) => pool.map((n) => option(n.index, n.name, selected)).join("");
function toast(message) {
  $("#toast").textContent = message;
  $("#toast").classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("#toast").classList.remove("show"), 3000);
}
function modal(title, body) {
  dialog.innerHTML = `<div class="modal-head"><h2 id="modal-title">${title}</h2><button class="square" data-action="close" aria-label="Close">${icon("X", 20)}</button></div><div class="body">${body}</div>`;
  if (!dialog.open) dialog.showModal();
}
function error(err) {
  modal(
    "Could not complete this action",
    `<p role="alert">${esc(err.message)}</p>${button("close", "Got it", null, "btn primary")}`,
  );
}
function defaults(f) {
  return {
    mode: demos.slice(0, 2).includes(f) ? "lost" : "normal",
    target: targets(f)[0]?.index,
    start: f.starts[0].index,
    retries: null,
    event: demos.includes(f) ? sample : {},
  };
}
function load(f) {
  flow = f;
  candidate = flow === demos[0] ? demos[1] : null;
  draft = defaults(f);
  page = "simulator";
  execute(false);
}
function execute(animate = true) {
  result = simulate(flow, draft);
  options = { ...draft };
  runID = ++sequence;
  logbook.unshift({ flow, options, result, runID, time: new Date().toLocaleTimeString("en-GB") });
  if (logbook.length > 20) logbook.pop();
  tab = "overview";
  render(animate);
  if (animate) toast("Run #" + runID + " complete · " + result.totals.duplicates + " duplicate effects");
}
function header() {
  return `<header><div class="wrap top"><button class="brand" data-action="simulator">${mark}FlowRehearsal</button>
    <nav>${Object.entries(nav)
      .map(([k, [glyph, name]]) => button(k, name, glyph, k === page ? "active" : ""))
      .join("")}</nav>
    <div class="tools">${button("privacy", "Local only", "LockKeyhole", "private")}${button("guide", "Guide", "BookOpen", "guide")}</div>
  </div></header>`;
}
function title() {
  const demo = demos.includes(flow);
  return `<div class="titlebar"><div class="name"><button class="choose" data-action="examples" title="Switch workflow"><h1>${esc(flow.name)}</h1>${icon("ChevronDown", 20)}</button>${demo ? '<span class="demo">Example</span>' : ""}</div>
  <div class="row">${button("import", "Import workflow", "Upload")}${button("export", "Export report", "Download")}</div></div>`;
}
function field(key, label, items, glyph) {
  return `<label class="field">${label}<span class="select">${glyph}<select id="${key}">${items}</select>${icon("ChevronDown", 16)}</span></label>`;
}
function controls() {
  const pool = targets(flow),
    fault = injects(draft.mode),
    t = flow.nodes[draft.target];
  const pending = Object.keys(draft).some((k) => draft[k] !== options[k]);
  const tries = draft.retries ?? t?.retries ?? 0;
  return `<div class="config-head"><h2>${icon("SlidersHorizontal", 18)} Scenario</h2><button data-action="reset" title="Reset settings" aria-label="Reset settings" class="square">${icon("RotateCcw", 16)}</button></div>
    ${flow.starts.length > 1 ? field("start", "Entry point", nodeNames(flow.starts, draft.start), icon("Zap")) : ""}
    ${field(
      "mode",
      "Test scenario",
      Object.entries(scenarios)
        .map(([k, [label]]) => option(k, label, draft.mode, injects(k) && !pool.length))
        .join(""),
      icon(scenarioIcon[draft.mode], 18),
    )}
    <p class="hint">${scenarios[draft.mode][1]}</p>
    ${
      fault
        ? field("target", "Target node", nodeNames(pool, draft.target), logo(t, 20)) +
          `
    <div class="between"><div><strong>Retries</strong><small>${draft.retries === null ? "From workflow" : 'Override · <button class="link" data-action="inherit">Use default</button>'}</small></div>
    <div class="counter"><button data-action="less" aria-label="Fewer retries" ${tries === 0 ? "disabled" : ""}>${icon("Minus", 15)}</button><output>${tries}</output><button data-action="more" aria-label="More retries" ${tries === 4 ? "disabled" : ""}>${icon("Plus", 15)}</button></div></div>`
        : ""
    }
    <button class="event" data-action="event">${icon("Braces", 17)} Test input ${icon("ChevronRight", 15)}</button>
    <button class="primary run" data-action="run">${icon("Play", 17)} Run rehearsal <kbd>${pending ? "Edited" : "Ctrl ↵"}</kbd></button>`;
}
function metric(glyph, text, value, color = "", extra = "") {
  return `<div class="metric ${color}"><span>${icon(glyph, 20)}</span><div><small>${text}</small><strong>${value}${extra}</strong></div></div>`;
}
function finding(f, fFlow, inspect = true, compact = false) {
  const n = fFlow.nodes[f.index];
  return `<div class="finding ${f.severity}">${icon(f.severity === "info" ? "Info" : "TriangleAlert", 20)}<div><strong>${esc(f.title)}</strong>
    <p>${n ? `<b>${esc(n.name)}</b> · ` : ""}${esc(f.detail)}</p>${compact ? "" : `<p class="tip">${esc(f.tip)}</p>`}</div>
    ${n && inspect ? `<button data-node="${n.index}">Inspect ${icon("ArrowRight", 15)}</button>` : ""}</div>`;
}
const clean =
  '<div class="finding clean">' +
  icon("CircleCheck", 20) +
  "<div><strong>No risks detected in this run</strong><p>Only modeled operations were checked. Test with your services before deploying.</p></div></div>";
function trace(rows, source) {
  return `<div class="table-wrap"><table><thead><tr><th>Event</th><th>Node</th><th>Attempt</th><th>Outcome</th><th>Effect</th></tr></thead><tbody>${rows
    .map((l) => {
      const n = source.nodes[l.index];
      return `<tr><td>#${l.delivery}</td><td><button class="node-link" data-node="${l.index}">${logo(n, 18)}${esc(n.name)}</button></td><td>${l.attempt || "—"}</td><td>${outcomes[l.outcome]}</td><td>${l.duplicate ? '<b class="alert">Duplicate</b>' : l.effect ? KINDS[n.kind] : "—"}</td></tr>`;
    })
    .join("")}</tbody></table></div>`;
}
function results() {
  const { totals: t, findings, log } = result;
  const tabs = {
    overview: ["Overview", "Activity", ""],
    log: ["Execution log", "List", pill(log.length)],
    findings: ["Findings", "TriangleAlert", pill(findings.length)],
  };
  return `<div class="results-head"><nav>${Object.entries(tabs)
    .map(([k, [text, glyph, count]]) => button(k, text + count, glyph, k === tab ? "active" : ""))
    .join("")}</nav>
    <span class="run-id">Run #${String(runID).padStart(2, "0")} <b>·</b> ${scenarios[result.mode][0]}</span></div>
    ${
      tab === "log"
        ? trace(log, flow)
        : `<div class="summary">${
            tab === "overview"
              ? `
    <div class="metrics">${metric("Workflow", "Nodes reached", t.reached, "blue", "<em> / " + t.nodes + "</em>")}${metric("Layers", "Simulated effects", t.effects, "teal")}${metric("RefreshCw", "Retries", t.retries, "violet")}${metric("Copy", "Duplicate effects", t.duplicates, t.duplicates ? "orange" : "blue")}</div>
    ${findings.length ? finding(findings[0], flow, true, true) : clean}
    ${findings.length > 1 ? button("findings", "View all " + findings.length + " findings", "ListChecks", "link all") : ""}`
              : findings.map((f) => finding(f, flow)).join("") || clean
          }</div>`
    }`;
}
function inspect(index) {
  const n = flow.nodes[index],
    s = result.stats[index];
  const findings = result.findings.filter((f) => f.index === index);
  modal(
    logo(n, 25) + esc(n.name),
    `
    <p>Node #${index + 1} · ${service(n)} · ${KINDS[n.kind]} · ${n.disabled ? "Disabled" : s.visits ? "Reached" : "Not reached"}</p>
    <p>${s.attempts} attempts · ${s.effects} effects · ${s.duplicates} duplicates · ${s.protected} suppressed</p>
    ${findings.map((f) => finding(f, flow, false)).join("")}
    ${
      result.log.some((l) => l.index === index)
        ? trace(
            result.log.filter((l) => l.index === index),
            flow,
          )
        : ""
    }
    ${targets(flow).includes(n) ? button("targetNode", "Test a fault here", "CloudOff") : ""}`,
  );
  if ($('[data-action="targetNode"]'))
    $('[data-action="targetNode"]').onclick = () => {
      draft.target = index;
      draft.retries = null;
      if (!injects(draft.mode)) draft.mode = "lost";
      dialog.close();
      $(".map").classList.remove("expanded");
      refreshControls();
      $("#mode").focus();
    };
}
function differences() {
  const { before, after, pairs, delta } = comparison;
  const label = (source, i) => (i === null ? "—" : esc(source.nodes[i].name));
  const stats = (data, key) => data?.[key] ?? 0;
  const changes = pairs.map(([i, j]) => {
    const a = before.stats[i],
      b = after.stats[j];
    const renamed = label(flow, i) !== label(candidate, j);
    return `<tr><td>${label(flow, i)}${renamed ? " → " + label(candidate, j) : ""}</td><td>${!a ? "Added" : !b ? "Removed" : KINDS[b.kind]}</td>${["effects", "duplicates", "protected", "failures"].map((k) => `<td>${stats(a, k)} → ${stats(b, k)}</td>`).join("")}</tr>`;
  });
  return `<div class="metrics compare-metrics">${[
    ["effects", "Layers", "Effects"],
    ["duplicates", "Copy", "Duplicates"],
    ["protected", "ShieldCheck", "Suppressed"],
    ["failures", "CircleX", "Failed steps"],
  ]
    .map(([k, g, l]) =>
      metric(
        g,
        l,
        before.totals[k] + " → " + after.totals[k],
        delta[k] === 0 ? "blue" : (k === "protected" ? delta[k] > 0 : delta[k] < 0) ? "teal" : "orange",
      ),
    )
    .join("")}</div>
  <div class="table-wrap"><table><thead><tr><th>Step</th><th>Operation</th><th>Effects</th><th>Duplicates</th><th>Suppressed</th><th>Failures</th></tr></thead><tbody>${changes.join("")}</tbody></table></div>
  <div class="summary"><h3>Candidate findings</h3>${after.findings.map((f) => finding(f, candidate, false)).join("") || clean}</div>`;
}
function comparePage() {
  comparison = null;
  let content = "";
  if (candidate) {
    try {
      comparison = compare(flow, candidate, options);
      content = differences();
    } catch (e) {
      content = '<p class="error">' + esc(e.message) + "</p>";
    }
  }
  return `<div class="titlebar"><h1>Compare workflows</h1><div class="row">${button("candidate", "Import candidate", "Upload")}${comparison ? button("export", "Export comparison", "Download") : ""}</div></div>
    <section class="card sub"><div class="intro">${icon("ArrowLeftRight", 20)} Run #${runID} · ${scenarios[result.mode][0]} · Same event and scenario ${button("simulator", "Change scenario", null, "link")}</div>
    <div class="versions"><div><small>Baseline</small><h2>${esc(flow.name)}</h2></div>${icon("ArrowRight", 19)}<div><small>Candidate</small><h2>${candidate ? esc(candidate.name) : "Select a second JSON export"}</h2></div></div>
    ${content || '<div class="empty"><p>Compare the effects of two workflow versions. Steps match by ID, then by name.</p>' + button("candidate", "Choose candidate", "Upload", "btn primary") + "</div>"}
    </section>`;
}
function historyPage() {
  return `<div class="titlebar"><h1>Run history</h1>${button("clear", "Clear history", "RotateCcw")}</div>
  <section class="card sub"><div class="intro">${icon("Clock")} The last 20 runs stay in this tab until you close it or reload.</div>
  ${logbook.map((r) => `<button class="history" data-restore="${r.runID}"><small>#${r.runID} · ${r.time}</small><strong>${esc(r.flow.name)}</strong><span>${scenarios[r.result.mode][0]}</span><span>${r.result.totals.effects} effects · ${r.result.totals.duplicates} duplicates</span>${icon("ChevronRight")}</button>`).join("") || '<p class="empty">Run a rehearsal to start a new history.</p>'}</section>`;
}
function refreshControls() {
  $(".settings").innerHTML = controls();
}
function render(animate = false) {
  releaseMap();
  app.innerHTML =
    header() +
    '<main class="wrap">' +
    (page === "simulator"
      ? title() +
        `<div class="workspace">${mapPanel(flow)}<aside class="card settings">${controls()}</aside></div>
    <section class="card results">${results()}</section>`
      : page === "compare"
        ? comparePage()
        : historyPage()) +
    `<footer>${icon("ShieldCheck", 15)} Simulation only. No live requests, payments or messages. <span>FlowRehearsal v0.1.0</span></footer></main>`;
  if (page === "simulator") bindMap(flow, result, animate);
}
function chooseFile() {
  file.value = "";
  file.click();
}
async function importFile(selected) {
  if (!selected) return;
  try {
    if (selected.size > MAX_BYTES) throw Error("File exceeds the 4 MiB limit.");
    const f = prepare(parseJSON(await selected.text()));
    dialog.close();
    if (uploadMode === "candidate") {
      candidate = f;
      render();
    } else load(f);
    toast("Workflow loaded locally");
  } catch (e) {
    error(e);
  }
}
file.onchange = () => importFile(file.files[0]);
function importDialog(kind) {
  uploadMode = kind;
  modal(
    kind === "candidate" ? "Import candidate" : "Import workflow",
    `
    <button class="drop" data-action="pick">${icon("FileJson", 32)}<strong>Choose an n8n JSON file</strong>or drop it here · up to 4 MiB</button>
    <p>In the n8n editor, open the workflow menu and select Download. Import one workflow at a time.</p>
    <p>Files stay in this tab. The simulator never executes imported code or sends network requests.</p>
    ${button("paste", "Paste JSON instead", "Braces")}`,
  );
  const drop = $(".drop");
  drop.ondragover = (e) => {
    e.preventDefault();
    drop.classList.add("over");
  };
  drop.ondragleave = () => drop.classList.remove("over");
  drop.ondrop = (e) => {
    e.preventDefault();
    importFile(e.dataTransfer.files[0]);
  };
}
function editor(event) {
  modal(
    event ? "Edit test input" : "Paste n8n JSON",
    `<p>${event ? "Use a sample JSON object. The model reads simple $json paths in conditions and idempotency headers. Run the rehearsal to apply changes." : "Paste a single workflow export. Up to 4 MiB."}</p>
  <textarea aria-label="JSON" spellcheck="false">${event ? esc(JSON.stringify(draft.event, null, 2)) : ""}</textarea><p id="validation" role="alert"></p>
  ${button("apply", event ? "Apply input" : "Import workflow", "Check", "btn primary")}`,
  );
  $("textarea").focus();
  $('[data-action="apply"]').onclick = () => {
    try {
      const value = parseJSON($("textarea").value);
      if (event) {
        if (!isObject(value)) throw Error("Enter a JSON object.");
        draft.event = value;
        refreshControls();
      } else {
        const f = prepare(value);
        if (uploadMode === "candidate") {
          candidate = f;
          render();
        } else load(f);
      }
      dialog.close();
    } catch (e) {
      $("#validation").textContent = e.message;
    }
  };
}
function download(format) {
  const payload = serialize(page === "compare" ? comparison : result, format);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([payload], { type: format === "json" ? "application/json" : "text/plain" }),
  );
  a.download =
    "FlowRehearsal-" +
    (page === "compare" ? "comparison-" : "") +
    "run-" +
    runID +
    (format === "json" ? ".json" : ".md");
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  dialog.close();
}
const actions = {
  close: () => dialog.close(),
  examples: () =>
    modal(
      "Choose a workflow",
      demos
        .map(
          (f, i) =>
            `<button data-demo="${i}" class="choice">${icon(["Workflow", "ShieldCheck", "GitBranch"][i], 21)}<span><strong>${esc(f.name)}</strong><small>${["Lost response and a payment retry", "Same order with an idempotency key", "Conditional routing with sample input"][i]}</small></span>${icon("ChevronRight")}</button>`,
        )
        .join("") + button("import", "Import workflow", "Upload"),
    ),
  run: () => execute(),
  reset: () => {
    draft = defaults(flow);
    refreshControls();
  },
  event: () => editor(true),
  import: () => importDialog("workflow"),
  candidate: () => importDialog("candidate"),
  pick: chooseFile,
  paste: () => editor(false),
  export: () =>
    modal(
      "Export report",
      `<p>Download the ${page === "compare" ? "comparison" : "results"} for run #${runID}. Reports use node numbers and omit workflow names, node names, URLs, credentials and input values.</p>${button("markdown", "Markdown · readable report", "FileText", "choice")}${button("json", "JSON · structured data", "FileDown", "choice")}`,
    ),
  markdown: () => download("markdown"),
  json: () => download("json"),
  clear: () => {
    logbook.length = 0;
    render();
    toast("History cleared. Current workflow stays open.");
  },
  privacy: () =>
    modal(
      "Local only",
      `<p>Simulation happens in your browser tab. Imported workflows are never uploaded. No account, telemetry or persistent browser storage is used.</p><p>Names appear on the map. Use synthetic input and check screenshots before sharing them. Reload to clear the session.</p>`,
    ),
  guide: () =>
    modal(
      "Rehearsal guide",
      `<h3>1. Choose a workflow</h3><p>Start with the included order example or import an n8n JSON export. Select any node on the map to inspect attempts. Drag to pan and use the zoom buttons to fit the graph.</p>
 <h3>2. Test a failure</h3><p>Pick a scenario, edit the test input and run a rehearsal. A lost response can repeat a successful action. A temporary failure happens before the first action. An outage rejects all attempts.</p>
 <h3>3. Check business effects</h3><p>Review the execution log and findings. Compare the order example with the keyed version to see how an idempotency key could prevent a duplicate charge. The provider must support that key.</p>
 <h3>Model limits</h3><p>This is a simulation of one event, with one visit per reachable node per delivery. It supports acyclic main connections and simple IF / Filter tests. It does not evaluate arbitrary expressions, transform data or emulate item batches. Unresolved branches show possible outcomes together.</p>
 <p>The standalone file includes Inter and Lucide. License notices are embedded in its source.</p>`,
    ),
};
document.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  const { action, node, demo, restore } = b.dataset;
  try {
    if (node !== undefined) return inspect(Number(node));
    if (demo !== undefined) {
      dialog.close();
      return load(demos[demo]);
    }
    if (restore) {
      const entry = logbook.find((r) => r.runID === Number(restore));
      ({ flow, result, options, runID } = entry);
      draft = { ...options };
      candidate = flow === demos[0] ? demos[1] : null;
      page = "simulator";
      tab = "overview";
      return render();
    }
    if (Object.hasOwn(nav, action)) {
      page = action;
      return render();
    }
    if (["overview", "log", "findings"].includes(action)) {
      tab = action;
      $(".results").innerHTML = results();
      return;
    }
    if (["less", "more", "inherit"].includes(action)) {
      draft.retries =
        action === "inherit"
          ? null
          : (draft.retries ?? flow.nodes[draft.target].retries) + (action === "more" ? 1 : -1);
      return refreshControls();
    }
    if (Object.hasOwn(actions, action)) actions[action]();
  } catch (err) {
    error(err);
  }
});
app.addEventListener("change", (e) => {
  const { id, value } = e.target;
  if (!["start", "target", "mode"].includes(id)) return;
  draft[id] = id === "mode" ? value : Number(value);
  if (id === "target") draft.retries = null;
  refreshControls();
  $("#" + id).focus();
});
document.addEventListener("keydown", (e) => {
  if (dialog.open) return;
  if (e.key === "Escape") $(".expanded")?.classList.remove("expanded");
  if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && page === "simulator") execute();
});
dialog.addEventListener("click", (e) => {
  if (e.target === dialog) dialog.close();
});
load(demos[0]);
