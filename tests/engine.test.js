import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseJSON, prepare, MAX_BYTES } from "../src/workflow.js";
import { simulate, compare } from "../src/simulate.js";
import { serialize } from "../src/report.js";

const get = (name) => parseJSON(readFileSync("examples/" + name + ".json", "utf8"));
const event = get("event"),
  order = prepare(get("order")),
  keyed = prepare(get("order-keyed")),
  approval = prepare(get("approval"));
function change(edit) {
  const data = get("order");
  edit(data, data.nodes[1]);
  return prepare(data);
}
const link = (node) => ({ node, type: "main", index: 0 });
const lost = { mode: "lost", event };

test("a single delivery fans out to both notifications", () => {
  const r = simulate(order);
  assert.deepEqual(r.totals, {
    nodes: 5,
    reached: 5,
    deliveries: 1,
    attempts: 5,
    effects: 4,
    duplicates: 0,
    protected: 0,
    retries: 0,
    failures: 0,
  });
  assert.deepEqual(r.traversed, [0, 1, 2, 3]);
  assert.deepEqual(r.findings, []);
});
test("lost response counts the first completed action before retry", () => {
  const r = simulate(order, lost);
  assert.equal(r.totals.duplicates, 1);
  assert.equal(r.stats[1].effects, 2);
  assert.equal(r.log[1].outcome, "lost");
  assert.equal(r.log[1].effect, true);
  assert.equal(r.log[2].duplicate, true);
  assert.equal(r.findings[0].severity, "high");
});
test("a transient failure does not complete the first action", () => {
  const r = simulate(order, { mode: "transient" });
  assert.equal(r.totals.retries, 1);
  assert.equal(r.totals.effects, 4);
  assert.equal(r.totals.duplicates, 0);
  assert.equal(r.log[1].effect, false);
});
test("persistent outage exhausts the retry budget", () => {
  const r = simulate(order, { mode: "outage", retries: 4 });
  assert.equal(r.totals.failures, 1);
  assert.equal(r.totals.reached, 2);
  assert.equal(r.stats[1].attempts, 5);
  assert.equal(r.totals.effects, 0);
});
test("zero retries leaves a completed but unacknowledged effect", () => {
  const r = simulate(order, { ...lost, retries: 0 });
  assert.equal(r.totals.effects, 1);
  assert.equal(r.totals.reached, 2);
  assert.equal(r.totals.failures, 1);
});
test("no retryOnFail means no implicit retry", () => {
  const f = change((d, n) => delete n.retryOnFail);
  assert.equal(simulate(f, lost).totals.retries, 0);
});
test("replay counts repeat work across every branch", () => {
  const r = simulate(order, { mode: "replay" });
  assert.equal(r.totals.duplicates, 4);
  assert.equal(r.findings.length, 4);
  assert.equal(r.totals.deliveries, 2);
});
test("honoring the operation key suppresses only the charge", () => {
  const r = simulate(keyed, { mode: "replay", event });
  assert.equal(r.totals.protected, 1);
  assert.equal(r.totals.duplicates, 3);
  assert.equal(r.stats[1].duplicates, 0);
});
test("missing and empty key fields do not suppress effects", () => {
  for (const orderId of [undefined, null, "", false, {}, [], "  "])
    assert.equal(simulate(keyed, { ...lost, event: { body: { orderId } } }).totals.duplicates, 1);
});
test("a static key is not proof of safe idempotency", () => {
  const data = get("order-keyed");
  data.nodes[1].parameters.headerParameters.parameters[0].value = "same-for-every-order";
  assert.equal(simulate(prepare(data), lost).totals.duplicates, 1);
});
test("regular error handling forwards the event", () => {
  const f = change((d, n) => (n.onError = "continueRegularOutput"));
  assert.equal(simulate(f, { mode: "outage" }).totals.reached, 5);
});
test("error output excludes the normal branch", () => {
  const f = change((d, n) => {
    n.onError = "continueErrorOutput";
    d.connections[n.name].main.push([link("Notify team")]);
  });
  const r = simulate(f, { mode: "outage" });
  assert.deepEqual(
    r.stats.map((s) => s.visits),
    [1, 1, 0, 0, 1],
  );
});
test("a failed notification does not block its sibling", () => {
  const r = simulate(order, { mode: "outage", target: 3 });
  assert.equal(r.stats[4].effects, 1);
  assert.equal(r.totals.effects, 3);
});
test("IF resolves a boolean on the test event", () => {
  const r = simulate(approval, { event });
  assert.equal(r.stats[2].visits, 1);
  assert.equal(r.stats[3].visits, 0);
});
test("IF routes false, reporting a fault that never fired", () => {
  const r = simulate(approval, { mode: "outage", target: 2, event: { body: { approved: false } } });
  assert.equal(r.stats[3].effects, 1);
  assert.equal(r.findings[0].code, "unreached");
});
test("unsupported conditions display both potential outcomes", () => {
  const r = simulate(approval);
  assert.equal(r.findings[0].code, "condition");
  assert.equal(r.totals.reached, 5);
});
test("arbitrary expressions and Code nodes are never executed", () => {
  const data = get("approval");
  data.nodes[1].parameters.conditions.conditions[0].leftValue = "={{ globalThis.didRun = true }}";
  data.nodes[2].type = "n8n-nodes-base.code";
  data.nodes[2].parameters = { jsCode: "globalThis.didRun = true" };
  const r = simulate(prepare(data), { event });
  assert.equal(globalThis.didRun, undefined);
  assert.ok(r.findings.some((f) => f.code === "unmodeled"));
});
test("an inactive step passes data without producing an effect", () => {
  const f = change((d, n) => (n.disabled = true));
  const r = simulate(f);
  assert.equal(r.stats[1].visits, 0);
  assert.equal(r.stats[2].effects, 1);
});
test("non-mutating requests are not counted as effects", () => {
  for (const method of ["GET", "HEAD", "OPTIONS"]) {
    const f = change((d, n) => (n.parameters.method = method));
    assert.equal(simulate(f, lost).stats[1].effects, 0);
  }
});
test("read operations, SQL text and unknown apps are distinct", () => {
  const f = change((d) => {
    d.nodes[2].parameters.operation = "executeQuery";
    d.nodes[3].parameters.operation = "getAll";
    d.nodes[4].type = "custom.future";
  });
  assert.deepEqual(
    f.nodes.slice(2).map((n) => n.kind),
    ["unknown", "read", "unknown"],
  );
});
test("multiple triggers require a single entry point", () => {
  const f = change((d) => d.nodes.push({ name: "Manual", type: "n8n-nodes-base.manualTrigger" }));
  assert.equal(simulate(f, { start: 5 }).totals.reached, 1);
  assert.equal(simulate(f).totals.reached, 5);
});
test("shared branches converge once with an explicit assumption", () => {
  const f = change((d) => (d.connections["Send receipt"] = { main: [[link("Notify team")]] }));
  const r = simulate(f);
  assert.equal(r.stats[4].effects, 1);
  assert.ok(r.findings.some((f) => f.code === "join"));
});
test("comparison aligns a renamed step by ID", () => {
  const data = get("order-keyed");
  data.nodes[1].name = "Payment";
  data.connections.Payment = data.connections["Charge card"];
  delete data.connections["Charge card"];
  data.connections["New order"].main[0][0].node = "Payment";
  const c = compare(order, prepare(data), lost);
  assert.equal(c.delta.duplicates, -1);
  assert.equal(c.delta.protected, 1);
  assert.equal(c.after.target, 1);
});
test("comparison shows additions and removals", () => {
  const c = compare(order, approval, { event });
  assert.ok(c.pairs.some(([a]) => a === null));
  assert.ok(c.pairs.some(([, b]) => b === null));
});
test("missing fault target is never silently reassigned", () => {
  assert.throws(() => compare(order, approval, lost), /missing/);
});
test("malformed JSON errors do not echo user input", () => {
  assert.throws(
    () => parseJSON("secret_name:secret_value"),
    (e) => !e.message.includes("secret"),
  );
});
test("an optional byte order mark is accepted", () => assert.deepEqual(parseJSON("\uFEFF{}"), {}));
test("size limit counts UTF-8 bytes", () =>
  assert.throws(() => parseJSON("ё".repeat(MAX_BYTES / 2 + 1)), /limit/));
test("rejects malformed or empty exports", () => {
  for (const v of [{}, null, [], { nodes: [], connections: {} }, { nodes: [null], connections: {} }])
    assert.throws(() => prepare(v));
});
test("rejects cycles", () =>
  assert.throws(
    () => change((d) => (d.connections["Notify team"] = { main: [[link("New order")]] })),
    /Loops/,
  ));
test("rejects missing targets", () => assert.throws(() => change((d) => d.nodes.pop()), /missing/));
test("rejects duplicate names", () =>
  assert.throws(() => change((d, n) => (n.name = "New order")), /Duplicate/));
test("rejects duplicate IDs", () => assert.throws(() => change((d, n) => (n.id = "new")), /Duplicate/));
test("rejects invalid scenario parameters", () => {
  for (const o of [
    { mode: "notreal" },
    { mode: "constructor" },
    { event: [] },
    { retries: -1 },
    { retries: 1.5 },
    { start: 3 },
    { mode: "lost", target: 0 },
  ])
    assert.throws(() => simulate(order, o));
});
test("reports omit raw names, credentials, IDs, secrets, event data and URLs", () => {
  const f = change((d, n) => {
    d.name = "private-test";
    n.id = "private-id";
    d.nodes[4].name = "private-label";
    d.connections["Save order"].main[0][1].node = "private-label";
    n.credentials = { password: "private-secret" };
    n.parameters.url = "https://private-url.example";
  });
  const result = compare(f, f, { mode: "replay", event: { name: "private-event" } });
  for (const format of ["text", "json", "markdown"])
    assert.doesNotMatch(serialize(result, format), /private-/);
});
test("repeated runs are deterministic and do not mutate the source", () => {
  const before = JSON.stringify(order);
  assert.deepEqual(simulate(order, lost), simulate(order, lost));
  assert.equal(JSON.stringify(order), before);
});
