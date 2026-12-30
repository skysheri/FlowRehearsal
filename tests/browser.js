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

test("the public build opens the race and switches to an atomic claim offline", async () => {
  const demo = "dist/index.html";
  if (process.env.INLINE_TEST === "1") {
    await page.goto("about:blank");
    await page.setContent(readFileSync(demo, "utf8"));
  } else await page.goto(pathToFileURL(demo).href);
  assert.match(await text("h1"), /One order/);
  await click("race");
  assert.match(await text(".recovery"), /Review needed/);
  assert.equal(await page.locator(".recovery td .review").count(), 4);
  assert.equal(
    await page
      .locator(".receipts b")
      .allTextContents()
      .then((x) => x.filter((t) => t.includes("200")).length),
    2,
  );
  assert.ok(parseInt(await text("#percent")) >= 80);
  await click("swapClaim");
  assert.match(await text(".recovery"), /Checks passed/);
  assert.equal(await page.locator(".recovery td .pass").count(), 4);
  assert.match(await text(".receipts"), /202 Already processing/);
  await click("log");
  assert.match(await text(".results"), /Already processing/);
});
test("resume, conflict and unconfirmed payment controls drive the journal", async () => {
  await choose("mode", "resume");
  assert.equal(await page.inputValue("#target"), "2");
  await click("run");
  assert.match(await text(".receipts"), /200 Resumed/);
  await choose("mode", "changed");
  await click("run");
  assert.match(await text(".receipts"), /409 Payload conflict/);
  await choose("mode", "unknown");
  await choose("lookup", "absent");
  await page.fill("#age", "29");
  await click("run");
  assert.match(await text(".recovery"), /Within provider timeout/);
  assert.equal(
    await page.locator(".recovery td").getByText("Not reached", { exact: true }).count(),
    3,
  );
  await page.fill("#age", "30");
  await click("run");
  assert.match(await text(".recovery"), /Retried with the same key/);
  await choose("lookup", "unknown");
  await click("run");
  assert.match(await text(".receipts"), /503 Needs review/);
  assert.match(await text(".recovery"), /started/);
  for (const width of [320, 390, 720, 850, 1024]) {
    await page.setViewportSize({ width, height: 820 });
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      "recovery " + width,
    );
  }
});
test("sequential replay can return already processed and restore journal settings", async () => {
  await choose("mode", "replay");
  await choose("journal", "atomic");
  await click("run");
  assert.match(await text(".recovery"), /200 Already processed/);
  await click("reset");
  await click("run");
  await click("history");
  await page.click('[data-restore="2"]');
  assert.equal(await page.inputValue("#journal"), "atomic");
  assert.match(await text(".recovery"), /200 Already processed/);
});

test("the changed payload editor handles a matching synthetic write and hides values", async () => {
  await choose("mode", "changed");
  await click("write");
  assert.match(await page.inputValue("textarea"), /simulatedRevision/);
  await page.fill("textarea", JSON.stringify(example("event")));
  await click("apply");
  await click("run");
  assert.match(await text(".receipts"), /200 Already processed/);
  await click("write");
  await page.fill("textarea", '{"internal":"private-second-write"}');
  await click("apply");
  await click("run");
  assert.match(await text(".receipts"), /409 Payload conflict/);
  await click("export");
  const pending = page.waitForEvent("download");
  await click("json");
  const body = readFileSync(await (await pending).path(), "utf8");
  assert.doesNotMatch(body, /private-second-write|DEMO-1042/);
  assert.equal(JSON.parse(body).recovery.passed, false);
});

test("batch example reveals duplicate receipts, then retries just the rejection", async () => {
  await click("live");
  await click("batchExample");
  assert.match(await text(".batch"), /Action succeeded/);
  assert.match(await text(".batch"), /49 duplicates · 0 missing/);
  assert.match(await text(".receipts"), /99 \/ 50/);
  assert.equal(await page.locator(".batch .effect-2").count(), 49);
  assert.match(await text(".batch .effect-1"), /#33/);
  await click("log");
  assert.equal(await page.locator(".results tbody tr").count(), 100);
  assert.match(await text(".results tbody tr:nth-child(33)"), /Item 33.*Service failure/s);
  await click("compare");
  assert.match(await text(".compare-metrics"), /99 → 50/);
  assert.match(await text(".compare-metrics"), /49 → 0/);
  await click("simulator");
  await click("overview");
  await click("swapScope");
  assert.match(await text(".batch"), /One effect per item/);
  assert.equal(await page.locator(".batch .effect-1").count(), 50);
  assert.equal(await page.inputValue("#retryScope"), "failed");
  await click("history");
  await page.click('[data-restore="2"]');
  assert.equal(await page.inputValue("#retryScope"), "all");
  assert.match(await text(".batch"), /49 duplicates/);
});

test("batch settings work offline at small widths and report invalid item numbers", async () => {
  await click("examples");
  await page.click('[data-demo="3"]');
  for (const width of [320, 390, 720, 900, 1024]) {
    await page.setViewportSize({ width, height: 830 });
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      "batch " + width,
    );
  }
  await page.fill("#items", "4");
  await click("run");
  assert.match(await text("dialog"), /rejected item/);
  await click("close");
  await page.fill("#failItem", "2");
  await choose("retryScope", "failed");
  assert.equal(await text("output"), "2");
  await click("less");
  await click("less");
  assert.equal(await text("output"), "0");
  await click("run");
  assert.match(await text(".batch"), /0 duplicates · 1 missing/);
  assert.match(await text(".batch .effect-0"), /#2/);
  await click("swapScope");
  assert.match(await text(".batch"), /4 \/ 4/);
  await click("swapScope");
  assert.match(await text(".batch"), /3 duplicates/);
});

test("five failures stay selected through history, selective retry and offline export", async () => {
  await click("live");
  await click("batchExample");
  await click("tryMany");
  assert.match(await text(".batch"), /45 duplicates/);
  assert.equal(await page.locator(".batch .rejected").count(), 5);
  assert.equal(await page.inputValue("#failItem"), "5,17,32-34");
  await click("swapScope");
  assert.match(await text(".batch"), /One effect per item/);
  await click("export");
  const download = page.waitForEvent("download");
  await click("json");
  const report = JSON.parse(readFileSync(await (await download).path(), "utf8"));
  assert.deepEqual(report.batch.failItems, [5, 17, 32, 33, 34]);
  assert.equal(report.totals.attempts, 55);
  await click("history");
  await page.click('[data-restore="3"]');
  assert.match(await text(".batch"), /45 duplicates/);
  await page.fill("#failItem", "2,4-6");
  await click("run");
  assert.match(await text(".batch"), /46 duplicates/);
  await page.fill("#failItem", "2,2-3");
  await click("run");
  assert.match(await text("dialog"), /distinct rejected items/);
  await click("close");
  assert.match(await text(".batch"), /46 duplicates/);
  await page.fill("#failItem", '" data-test="inert');
  await click("more");
  assert.equal(await page.locator("#failItem[data-test]").count(), 0);
  await page.fill("#items", "200");
  await page.fill("#failItem", "1-200");
  await click("run");
  assert.equal(await page.locator(".batch .rejected").count(), 200);
  for (const width of [320, 390, 720, 900, 1024]) {
    await page.setViewportSize({ width, height: 820 });
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      "many at " + width,
    );
  }
});

test("select a workflow from a backup and compare it with another entry without mixing them", async () => {
  const other = example("order");
  other.name = "<b>private-label</b>";
  const backup = [other, example("batch"), example("batch-keyed")];
  await click("import");
  await upload(backup);
  await page.waitForSelector("#workflowIndex");
  assert.equal(await page.locator("#workflowIndex b").count(), 0);
  assert.equal(await page.locator('[data-action="loadSelection"]').isDisabled(), true);
  await choose("workflowIndex", "2");
  await click("loadSelection");
  assert.equal(await text("h1"), "Batch receipts");
  assert.equal(await page.locator(".step").count(), 2);
  await choose("mode", "batch");
  await page.fill("#failItem", "1,5,8-10");
  await click("run");
  await click("compare");
  await click("candidate");
  await click("paste");
  await page.fill("textarea", JSON.stringify(backup));
  await click("apply");
  await choose("workflowIndex", "3");
  await click("loadSelection");
  assert.match(await text(".compare-metrics"), /95 → 50/);
  await click("export");
  const download = page.waitForEvent("download");
  await click("json");
  const data = readFileSync(await (await download).path(), "utf8");
  assert.doesNotMatch(data, /private-label|Batch receipts|Send receipts|example.invalid/);
  assert.equal(JSON.parse(data).after.batch.passed, true);
});

test("cancel, invalid selection and single-workflow arrays leave imports predictable", async () => {
  await click("import");
  await upload([{ nodes: [], connections: {} }, example("approval")]);
  await choose("workflowIndex", "1");
  await click("loadSelection");
  assert.match(await text("#validation"), /at least one/);
  await click("close");
  assert.equal(await text("h1"), "Order fulfillment");
  await click("import");
  await upload([example("approval")]);
  await page.waitForFunction(() => !document.querySelector("dialog").open);
  assert.equal(await text("h1"), "Order approval");
});

test("the same n8n export file can be selected again as a candidate", async () => {
  const path = "examples/batch-backup.json";
  await click("import");
  await page.setInputFiles("#file", path);
  await choose("workflowIndex", "1");
  await click("loadSelection");
  await choose("mode", "batch");
  await click("run");
  await click("tryMany");
  await click("compare");
  await click("candidate");
  await page.setInputFiles("#file", path);
  await choose("workflowIndex", "2");
  await click("loadSelection");
  assert.match(await text(".compare-metrics"), /45 → 0/);
  assert.equal(await page.locator("#workflowIndex option").count(), 0);
});

test("mixed failures separate missing, completed and unresolved receipts offline", async () => {
  await click("live");
  await click("tryMixed");
  assert.match(await text(".batch"), /0 duplicates · 0 missing · 1 unknown/);
  assert.match(await text(".batch .effect-null"), /#6/);
  assert.match(await text(".checks-list"), /Manual review/);
  assert.equal(await page.locator(".checks-timeline span").count(), 4);
  assert.equal(await page.locator(".effect-1").count(), 7);
  await click("export");
  const download = page.waitForEvent("download");
  await click("json");
  const data = JSON.parse(readFileSync(await (await download).path(), "utf8"));
  assert.equal(data.batch.counts[5], null);
  assert.deepEqual(
    data.reconciliations[1].checks.map((c) => c.at),
    [10, 30, 70],
  );
  assert.equal(data.totals.attempts, 9);
  await click("swapScope");
  assert.match(await text(".batch"), /Whole batch held/);
  assert.match(await text(".batch"), /1 missing · 1 unknown/);
  await click("compare");
  assert.match(await text(".batch-warning"), /Unknown items · 1 → 1/);
  await click("simulator");
  await click("swapScope");
  await click("tryFound");
  assert.match(await text(".batch"), /One effect per item/);
  assert.equal(await page.locator(".effect-1").count(), 8);
  assert.match(await text(".receipts"), /Items retried\s+1/);
  await click("tryUnclear");
  await click("tryAbsent");
  assert.match(await text(".receipts"), /Items retried\s+2/);
  await click("swapScope");
  assert.match(await text(".batch"), /6 duplicates/);
  await click("compare");
  assert.match(await text(".compare-metrics"), /6 → 0/);
  await click("history");
  await page.click('[data-restore="2"]');
  assert.equal(await page.inputValue("#timeoutItems"), "6");
  assert.match(await text(".batch"), /Manual review/);
  for (const width of [320, 375, 641, 780, 1024]) {
    await page.setViewportSize({ width, height: 820 });
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      "mixed at " + width,
    );
  }
});

test("custom failure ranges reject overlap and allow timeout-only batches", async () => {
  await click("examples");
  await page.click('[data-demo="3"]');
  await page.click(".batch-extra summary");
  await page.fill("#timeoutItems", "32-34");
  await click("run");
  assert.match(await text("dialog"), /only one first-pass/);
  await click("close");
  await page.fill("#failItem", "");
  await page.fill("#lostItems", "4,5");
  await choose("lookup", "absent");
  await choose("lookupAt", "3");
  await choose("retryScope", "failed");
  await click("run");
  assert.match(await text(".batch"), /One effect per item/);
  assert.equal(await page.locator(".check-row").count(), 5);
  assert.match(await text(".receipts"), /Items retried\s+3/);
  await page.fill("#lostItems", "");
  await choose("lookup", "unknown");
  await click("run");
  assert.equal(await page.locator(".effect-null").count(), 3);
  assert.equal(await page.locator(".effect-0").count(), 0);
  await click("log");
  assert.match(await text(".results"), /Timed out · effect unknown/);
  assert.match(await text(".results"), /70s/);
});

test("unconfirmed payment timeline stops on settlement and keeps review details private", async () => {
  await choose("mode", "unknown");
  await choose("lookupAt", "3");
  await page.fill("#age", "30");
  await click("run");
  assert.equal(await page.locator(".checks-timeline span").count(), 3);
  assert.match(await text(".checks-timeline"), /90s Already applied/);
  assert.match(await text(".recovery"), /Checks passed/);
  await choose("lookup", "unknown");
  await click("run");
  assert.match(await text(".recovery"), /Manual review · retry blocked/);
  await click("export");
  const download = page.waitForEvent("download");
  await click("markdown");
  const content = readFileSync(await (await download).path(), "utf8");
  assert.match(content, /event-1\/step-2/);
  assert.match(content, /30s unknown → 50s unknown → 90s unknown · MANUAL REVIEW/);
  assert.doesNotMatch(content, /DEMO-1042|Charge card|stripe.com/);
});

test("booking demo shows both successful deliveries, step counts and isolated fault previews", async () => {
  await click("live");
  await click("followUp");
  assert.equal(await page.inputValue("#mode"), "acceptance");
  assert.equal(await page.inputValue("#target"), "2");
  assert.match(
    await text(".case-status"),
    /Sequential.*200 \+ 200.*Pass.*Concurrent.*200 \+ 200.*Review/s,
  );
  assert.equal(await page.locator(".acceptance tbody .review").count(), 3);
  assert.match(
    await text(".acceptance tbody tr:nth-child(2)"),
    /Create booking.*1 \/ 1.*2 \/ 1.*failed.*unknown/s,
  );
  assert.match(
    await text(".incidents"),
    /Error Trigger · alert only.*Manual review · retry blocked/s,
  );
  assert.match(await text(".checks-box"), /30s.*50s.*90s/s);
  await click("swapClaim");
  assert.match(await text(".acceptance"), /Checks passed/);
  assert.equal(await page.locator(".acceptance tbody .pass").count(), 6);
  assert.match(await text(".case-status"), /200 \+ 202/);
  await click("history");
  await page.click('[data-restore="2"]');
  assert.equal(await page.inputValue("#journal"), "check");
  assert.equal(await page.locator(".acceptance tbody .review").count(), 3);
});
test("acceptance checks handle edited targets, continued failures and private imported labels", async () => {
  const raw = example("follow-up");
  raw.name = "Private <b>label</b>";
  raw.nodes[3].onError = "continueRegularOutput";
  await click("import");
  await upload(raw);
  await page.waitForSelector("text=Update CRM");
  await choose("mode", "acceptance");
  await choose("target", "3");
  await click("run");
  assert.match(await text(".incident-title"), /Private <b>label<\/b>/);
  assert.match(await text(".incidents"), /Update CRM.*Continued · no Error Trigger/s);
  assert.match(await text(".acceptance"), /Review needed/);
  await click("export");
  const pending = page.waitForEvent("download");
  await click("json");
  const body = readFileSync(await (await pending).path(), "utf8");
  assert.doesNotMatch(body, /Private|Create booking|Update CRM/);
  assert.equal(JSON.parse(body).acceptance.failure.errorTrigger, false);
});
test("booking example opens offline and keeps four results per step on mobile", async () => {
  await page.setViewportSize({ width: 360, height: 840 });
  await click("examples");
  await page.click('[data-demo="4"]');
  await page.waitForSelector(".acceptance");
  assert.equal(await text("h1"), "Booking follow-up");
  assert.equal(await page.locator(".acceptance tbody td[data-label]").count(), 12);
  assert.ok(
    await page
      .locator(".acceptance .table-wrap")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  );
  await click("swapClaim");
  assert.match(await text(".acceptance"), /Checks passed/);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});
