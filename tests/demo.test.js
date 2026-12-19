import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { prepare } from "../src/workflow.js";
import { tour, tourPage } from "../web/tour.js";
const get = (name) => JSON.parse(readFileSync("examples/" + name + ".json"));
const demos = ["order", "order-keyed"].map((n) => prepare(get(n)));
for (const mode of ["normal", "replay", "lost", "transient", "outage"]) {
  for (const key of [true, false]) {
    test(mode + " with key " + key, () => {
      Object.assign(tour, { key, mode });
      const page = tourPage(demos, get("event"));
      const stamps = Array.from(page.matchAll(/class="stamp">([A-Za-z]+)</g), (m) => m[1]);
      const expected = {
        normal: ["Charged"],
        outage: ["Declined", "Declined"],
        transient: ["Declined", "Charged"],
      }[mode] || ["Charged", key ? "Suppressed" : "Duplicate"];
      assert.deepEqual(stamps, expected);
      const total = expected.filter((x) => x === "Charged" || x === "Duplicate").length * 84;
      assert.ok(page.includes("<b>$" + total + ".00</b>"));
      assert.ok(page.includes('aria-checked="' + key + '"'));
      assert.equal(
        page.match(/data-seek=/g).length,
        { normal: 5, lost: 6, outage: 3, replay: 10, transient: 6 }[mode],
      );
    });
  }
}

test("play, pause, skip, change modes and compare use the same event model", async () => {
  const { connectTour, halt } = await import("../web/tour.js");
  const controls = {},
    seen = [];
  const mk = () => ({
    setAttribute() {},
    focus() {},
    classList: { toggle() {} },
  });
  const steps = Array.from({ length: 6 }, mk);
  const root = {
    querySelector: (s) => (controls[s] ??= mk()),
    querySelectorAll: (s) => (s === "[data-seek]" ? steps : []),
  };
  const globals = globalThis.document;
  try {
    globalThis.document = {
      querySelector: (s) => (s === ".tour-body" ? root : root.querySelector(s)),
    };
    Object.assign(tour, { key: false, mode: "lost" });
    connectTour(demos, get("event"), {
      render: () => seen.push("render"),
      compare: (m) => seen.push(m),
    });
    controls[".player"].onclick();
    assert.match(controls[".stage"].textContent, /1 \/ 6/);
    controls[".player"].onclick();
    steps[1].onclick();
    assert.match(controls[".stage"].textContent, /response lost/);
    steps[2].onclick();
    assert.match(controls[".stage"].textContent, /charged again/);
    controls[".key-switch"].onclick();
    assert.equal(tour.key, true);
    controls["#demo-mode"].onchange({ target: { value: "outage" } });
    controls[".full"].onclick();
    assert.deepEqual(seen, ["render", "render", "outage"]);
  } finally {
    halt();
    globalThis.document = globals;
  }
});

test("the public page shares a fixed address and keeps workflows local", () => {
  const page = tourPage(demos, get("event"));
  assert.match(page, /data-action="shareDemo"/);
  assert.match(page, /github.com\/skysheri\/FlowRehearsal\/issues/);
  const html = readFileSync("web/index.html", "utf8");
  const app = readFileSync("web/app.js", "utf8");
  assert.match(html, /rel="canonical" href="\.\/"/);
  assert.match(
    html,
    /property="og:image" content="https:\/\/raw\.githubusercontent\.com\/skysheri\/FlowRehearsal\//,
  );
  assert.ok(html.includes("connect-src 'none'"));
  const shared = app.match(/shareDemo: async \(\) => \{\s*const url = "([^"]+)"/)[1];
  assert.equal(new URL(shared).search, "");
  assert.equal(new URL(shared).protocol, "https:");
  assert.doesNotMatch(html + page + app, /outreach|noindex|data-copy=|location.hash/);
});
