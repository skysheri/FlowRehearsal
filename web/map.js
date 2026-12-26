import { icon, logo, service, escape as esc } from "./icons.js";

export function mapPanel(flow, isolated = false) {
  return `<section class="card map" aria-label="Workflow map">
    <div class="mapheader"><h2>${icon("Workflow", 18)} Workflow map</h2>
      <div class="legend"><span>Completed</span><span>At risk</span><span>${isolated ? "Outside test" : "Skipped"}</span></div>
      <button class="square fit" data-action="expand" title="Toggle full screen" aria-label="Toggle full screen">${icon("Maximize", 16)}</button>
    </div>
    <div id="canvas" tabindex="0" aria-label="Drag to pan. Use the arrow keys to move around the map."><div id="plane"></div></div>
    <div class="zoom"><button data-action="minus" aria-label="Zoom out">${icon("Minus", 16)}</button><button data-action="resetZoom" title="Reset zoom" id="percent"></button><button data-action="plus" aria-label="Zoom in">${icon("Plus", 16)}</button><button data-action="fit" title="Fit workflow" aria-label="Fit workflow">${icon("Scan", 16)}</button></div>
    <span class="counts">${flow.nodes.length} nodes <b>·</b> ${flow.edges.length} ${flow.edges.length === 1 ? "connection" : "connections"}</span></section>`;
}
let observer;
export function releaseMap() {
  observer?.disconnect();
  observer = null;
}
export function bindMap(flow, run, animate = false) {
  observer?.disconnect();
  const canvas = document.querySelector("#canvas"),
    plane = document.querySelector("#plane");
  let manualZoom = false,
    zoom = 1,
    dx = 0,
    dy = 0,
    fullWidth,
    fullHeight,
    lastW,
    lastH;
  const columns = [];
  for (const n of flow.nodes) (columns[n.rank] ??= []).push(n);
  function paint() {
    plane.style.transform = `translate(${dx}px,${dy}px) scale(${zoom})`;
    plane.style.setProperty("--label-zoom", Math.min(1.47, Math.max(1, 1 / zoom)));
    document.querySelector("#percent").textContent = Math.round(zoom * 100) + "%";
  }
  function fit() {
    dx = dy = 0;
    zoom = Math.max(
      0.08,
      Math.min(1, canvas.clientWidth / fullWidth, (canvas.clientHeight - 28) / fullHeight),
    );
    paint();
  }
  function draw() {
    if (!canvas.isConnected) return;
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (w === lastW && h === lastH) return;
    lastW = w;
    lastH = h;
    const gap = Math.min(270, Math.max(172, (w - 224) / Math.max(columns.length - 1, 1)));
    const vertical = Math.max(152, Math.min(192, (h - 40) / 2));
    const maxRows = Math.max(...columns.map((c) => c.length));
    fullWidth = (columns.length - 1) * gap + 174;
    fullHeight = (maxRows - 1) * vertical + 174;
    const coords = [];
    columns.forEach((col, i) =>
      col.forEach((n, j) => {
        coords[n.index] = [
          (i - (columns.length - 1) / 2) * gap,
          (j - (col.length - 1) / 2) * vertical - 20,
        ];
      }),
    );
    const done = new Set(run.traversed);
    const paths = flow.edges
      .map((e) => {
        const [x, y] = coords[e.from],
          [a, b] = coords[e.to],
          mid = (x + a) / 2;
        const active = done.has(e.index);
        const curve =
          a - x > gap * 1.1
            ? `C ${x + 106} ${y}, ${x + 80} ${y - 95}, ${x + 124} ${y - 95} L ${a - 124} ${b - 95} Q ${a - 84} ${b - 95} ${a - 74} ${b - 38} T ${a - 44} ${b}`
            : `C ${mid + 14} ${y}, ${mid - 14} ${b}, ${a - 44} ${b}`;
        const label =
          flow.nodes[e.from].kind === "condition"
            ? `<text x="${x + 52}" y="${y + (e.port ? 32 : -21)}">${e.port ? "false" : "true"}</text>`
            : "";
        return `<path class="${active ? "live" : "dim"}" d="M ${x + 40} ${y} ${curve}" marker-end="url(#${active ? "end" : "dim"})"/>${label}`;
      })
      .join("");
    const nodes = flow.nodes
      .map((n) => {
        const [x, y] = coords[n.index],
          s = run.stats[n.index];
        const status = !s.visits
          ? "skipped"
          : s.duplicates ||
              s.failures ||
              run.findings.some((f) => f.index === n.index && f.severity === "warning")
            ? "risk"
            : "ok";
        return `<button data-node="${n.index}" aria-label="${esc(n.name)} · ${run.batch && !s.visits ? "outside test" : status}" title="${esc(n.name)}" class="step ${status}" style="left:${x}px;top:${y}px;--delay:${Math.min(n.rank * 95, 670)}ms">
      ${s.retries ? `<span class="retry">${icon("RefreshCw", 12)} ${s.retries} ${s.retries === 1 ? "retry" : "retries"}</span>` : ""}
      <span class="tile">${logo(n, 39)}${n.incoming.length ? '<i class="input"></i>' : ""}${n.outgoing.length ? '<i class="output"></i>' : ""}
      <b class="state">${status === "risk" ? "!" : icon(status === "skipped" ? "Minus" : "Check", 13)}</b></span>
      <span class="caption"><strong>${esc(n.name)}</strong><small>${service(n)}</small></span></button>`;
      })
      .join("");
    plane.innerHTML = `<svg class="paths" width="1" height="1" style="overflow:visible" aria-hidden="true"><defs>${["end", "dim"].map((id, i) => `<marker id="${id}" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto"><path fill="${i ? "#b5bdcc" : "#6c77e9"}" d="M0 0 8 4 0 8Z"/></marker>`).join("")}</defs>${paths}</svg>${nodes}`;
    plane.classList.toggle("running", animate);
    animate = false;
    if (!manualZoom || w < fullWidth || h < fullHeight) fit();
    else paint();
  }
  draw();
  observer = new ResizeObserver(draw);
  observer.observe(canvas);
  const map = canvas.closest(".map");
  const scale = (ratio) => {
    manualZoom = true;
    const next = Math.min(2.5, Math.max(0.08, zoom * ratio));
    dx *= next / zoom;
    dy *= next / zoom;
    zoom = next;
    paint();
  };
  map.onclick = (e) => {
    switch (e.target.closest("button")?.dataset.action) {
      case "expand":
        map.classList.toggle("expanded");
        break;
      case "plus":
        scale(1.2);
        break;
      case "minus":
        scale(1 / 1.2);
        break;
      case "resetZoom":
        manualZoom = true;
        dx = dy = 0;
        zoom = 1;
        paint();
        break;
      case "fit":
        manualZoom = false;
        fit();
    }
  };
  canvas.onwheel = (e) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      scale(e.deltaY > 0 ? 0.9 : 1.1);
    }
  };
  canvas.onpointerdown = (e) => {
    if (e.target.closest("button")) return;
    canvas.setPointerCapture(e.pointerId);
    const a = e.clientX - dx,
      b = e.clientY - dy;
    canvas.onpointermove = (m) => {
      dx = m.clientX - a;
      dy = m.clientY - b;
      paint();
    };
  };
  canvas.onlostpointercapture = () => (canvas.onpointermove = null);
  canvas.onkeydown = (e) => {
    if (!e.key.startsWith("Arrow")) return;
    e.preventDefault();
    dx += e.key === "ArrowLeft" ? 40 : e.key === "ArrowRight" ? -40 : 0;
    dy += e.key === "ArrowUp" ? 40 : e.key === "ArrowDown" ? -40 : 0;
    paint();
  };
}
