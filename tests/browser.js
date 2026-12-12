import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";

const file = "dist/FlowRehearsal-offline.html";
const html = readFileSync(file, "utf8");
let browser, page, errors;
before(async () => {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
});
after(async () => await browser?.close());
beforeEach(async () => {
  errors = [];
  page = await browser.newPage({
    offline: true,
    viewport: { width: 1440, height: 970 },
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(4000);
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("request", (r) => {
    if (/^https?:/.test(r.url())) errors.push("Network request attempted");
  });
  if (process.env.INLINE_TEST === "1") await page.setContent(html);
  else await page.goto(pathToFileURL(file).href);
  await page.waitForSelector(".step");
});
afterEach(async () => {
  await page?.close();
  assert.deepEqual(errors, []);
});
const click = (key) =>
  page
    .locator('[data-action="' + key + '"]:visible')
    .first()
    .click();
const text = (selector) => page.locator(selector).innerText();
const choose = (id, value) => page.selectOption("#" + id, value);
async function upload(data) {
  await page.setInputFiles("#file", {
    name: "workflow.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(data)),
  });
}
const example = (name) => JSON.parse(readFileSync("examples/" + name + ".json", "utf8"));

test("offline example identifies the double charge", async () => {
  assert.equal(await page.locator(".step").count(), 5);
  assert.match(await text(".summary"), /Possible duplicate charge/);
  assert.equal(await page.locator(".step.risk").count(), 1);
  assert.equal(await page.locator(".paths .live").count(), 4);
});
test("inspector explains retries and recommends mitigation", async () => {
  await page.click(".step.risk");
  assert.match(await text("dialog"), /idempotency key/);
  assert.equal(await page.locator("dialog tbody tr").count(), 2);
  await click("close");
  await click("log");
  assert.equal(await page.locator(".results tbody tr").count(), 6);
});
test("normal run, replay and history restore", async () => {
  await choose("mode", "normal");
  await click("run");
  assert.match(await text(".summary"), /No risks/);
  await choose("mode", "replay");
  await click("run");
  await click("findings");
  assert.equal(await page.locator(".high").count(), 4);
  await click("history");
  await page.click('[data-restore="2"]');
  assert.match(await text(".summary"), /No risks/);
});
test("outage and retry controls stop the selected branch", async () => {
  await choose("mode", "outage");
  await click("more");
  await click("run");
  assert.equal(await text("output"), "2");
  assert.equal(await page.locator(".step.skipped").count(), 3);
  assert.match(await text(".summary"), /Branch stopped/);
});
test("candidate comparison calculates the change in duplicates", async () => {
  await click("compare");
  assert.match(await text(".compare-metrics"), /1 → 0/);
  await click("candidate");
  await upload(example("order"));
  await page.waitForFunction(() => !document.querySelector("dialog").open);
  assert.match(await text(".compare-metrics"), /1 → 1/);
});
test("file import and test input switch the IF branch", async () => {
  await click("import");
  await upload(example("approval"));
  await page.waitForSelector("text=Order approval");
  await click("event");
  await page.fill("textarea", '{"body":{"approved":false}}');
  await click("apply");
  await click("run");
  assert.match(await text('.step.skipped[data-node="2"]'), /Save order/);
  assert.equal(await page.locator(".step.ok").count(), 3);
});
test("invalid workflow leaves the last run intact", async () => {
  await click("import");
  await click("paste");
  await page.fill("textarea", "{invalid");
  await click("apply");
  assert.match(await text("#validation"), /Invalid JSON/);
  await click("close");
  assert.equal(await text("h1"), "Order fulfillment");
});
test("imported labels render as inert text and are omitted from downloads", async () => {
  const data = example("order");
  data.name = '<img src=x onerror="alert(1)">';
  data.nodes[4].name = "secret-node";
  data.connections["Save order"].main[0][1].node = "secret-node";
  await click("import");
  await upload(data);
  await page.waitForSelector("text=secret-node");
  assert.equal(await text("h1"), data.name);
  assert.equal(await page.locator("img").count(), 0);
  for (const fmt of ["json", "markdown"]) {
    await click("export");
    const downloading = page.waitForEvent("download");
    await click(fmt);
    const download = await downloading;
    const body = readFileSync(await download.path(), "utf8");
    assert.doesNotMatch(body, /secret-node|alert\(1\)|stripe.com/);
    if (fmt === "json") assert.equal(JSON.parse(body).totals.nodes, 5);
  }
});
test("map zoom and expand controls work", async () => {
  await click("plus");
  assert.equal(await text("#percent"), "120%");
  await click("fit");
  assert.equal(await text("#percent"), "100%");
  await click("expand");
  assert.equal(await page.locator(".expanded").count(), 1);
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".expanded").count(), 0);
});
test("narrow screens keep the page within the viewport", async () => {
  for (const width of [320, 390, 720, 780, 915, 1100]) {
    await page.setViewportSize({ width, height: 830 });
    for (const key of ["simulator", "compare", "history"]) {
      await click(key);
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        key + " at " + width,
      );
    }
  }
});
