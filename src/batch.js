import { reconcile } from "./reconcile.js";

// Normalize once so the order of the input list never changes delivery order.
function itemList(items, value, label = "rejected items") {
  const invalid =
    "Choose distinct " + label + " from 1 to the batch size. Use numbers or ranges, e.g. 2,5-7.";
  const selected = new Set();
  function add(item) {
    if (!Number.isInteger(item) || item < 1 || item > items || selected.has(item))
      throw Error(invalid);
    selected.add(item);
  }
  if (value === undefined) return [];
  if (Array.isArray(value) && value.length && value.length <= items) {
    for (const item of value) add(item);
  } else if (typeof value === "string" && value.length <= 1200) {
    for (const part of value.split(",")) {
      const match = /^(\d{1,3})(?:\s*-\s*(\d{1,3}))?$/.exec(part.trim());
      if (!match) throw Error(invalid);
      const start = Number(match[1]),
        end = Number(match[2] ?? match[1]);
      if (end < start || end > items) throw Error(invalid);
      for (let item = start; item <= end; item++) add(item);
    }
  } else throw Error(invalid);
  return [...selected].sort((a, b) => a - b);
}

// The ordinary walk only selects a reachable action. A batch models that action
// in isolation, with synthetic item numbers and no imported per-item data.
export function simulateBatch(flow, options, route, stats) {
  const { items = 50, retryScope = "all", retries = null } = options;
  if (!Number.isInteger(items) || items < 2 || items > 200)
    throw Error("Batch size must be an integer from 2 to 200.");
  const { failItem, lostItems: lost, timeoutItems: timedOut } = options;
  if (failItem !== undefined && options.failItems !== undefined)
    throw Error("Choose either a single rejected item or a list.");
  const lostItems = itemList(items, lost, "lost reply items");
  const timeoutItems = itemList(items, timedOut, "timeout items");
  const failItems = itemList(items, failItem === undefined ? options.failItems : [failItem]);
  if (!failItems.length && !lostItems.length && !timeoutItems.length)
    failItems.push(Math.min(33, items));
  const faults = new Map();
  for (const [type, ids] of [
    ["failed", failItems],
    ["lost", lostItems],
    ["timedOut", timeoutItems],
  ]) {
    for (const item of ids) {
      if (faults.has(item)) throw Error("An item can have only one first-pass failure type.");
      faults.set(item, type);
    }
  }
  if (!["all", "failed"].includes(retryScope)) throw Error("Choose all or failed for retry scope.");

  const reachable = (n) => n.effect && route.stats[n.index].visits > 0;
  const target = options.target ?? flow.nodes.find(reachable)?.index;
  if (!Number.isInteger(target) || !flow.nodes[target] || !reachable(flow.nodes[target]))
    throw Error("Select an enabled action reached by the test input.");
  const node = flow.nodes[target];
  const ancestors = new Set([target]);
  const active = new Set(route.traversed);
  for (const i of [...flow.order].reverse()) {
    if (!ancestors.has(i)) continue;
    for (const edge of flow.nodes[i].incoming) if (active.has(edge.index)) ancestors.add(edge.from);
  }
  const assumptions = route.findings.filter(
    (f) => f.index === null || (ancestors.has(f.index) && f.code !== "key"),
  );
  if (assumptions.some((f) => f.code === "condition" || f.code === "outputs"))
    throw Error("Resolve the routing to this action with a test input before testing a batch.");

  const counts = Array(items).fill(0);
  const keyed = node.key?.path.join(".") === "itemId";
  const log = [],
    reconciliations = [];
  const s = stats[target];
  s.visits = 1;
  function attempt(item, pass) {
    const fault = pass === 1 ? faults.get(item) : undefined;
    const unknown = fault === "timedOut";
    const rejected = fault === "failed";
    const repeat = counts[item - 1] > 0;
    const suppressed = keyed && repeat;
    const effect = unknown ? null : !rejected && !suppressed;
    const duplicate = effect === true && repeat;
    if (unknown) counts[item - 1] = null;
    if (unknown || fault === "lost") {
      // A lost acknowledgement is a known completed write in the model.
      // Timeouts have no known effect until the simulated status check.
      reconciliations.push(
        unknown
          ? reconcile(
              target,
              item,
              10,
              options.lookup === undefined ? "unknown" : options.lookup,
              options.lookupAt === undefined ? 2 : options.lookupAt,
            )
          : reconcile(target, item, 10, "found", 1),
      );
    }
    s.attempts++;
    if (effect) {
      counts[item - 1]++;
      s.effects++;
    }
    if (duplicate) s.duplicates++;
    if (suppressed) s.protected++;
    log.push({
      index: target,
      delivery: 1,
      item,
      attempt: pass,
      outcome: fault ?? (suppressed ? "protected" : "success"),
      effect,
      duplicate,
    });
  }
  for (let item = 1; item <= items; item++) attempt(item, 1);
  const firstSucceeded = items - faults.size;
  // Check all outstanding items in time order. Lookups are observations,
  // never service attempts. Only a previously unknown effect can be credited.
  for (let round = 0; round < 3; round++) {
    for (const { item, checks } of reconciliations) {
      const check = checks[round];
      if (!check) continue;
      const effect = check.result === "found" && counts[item - 1] === null;
      if (effect) {
        counts[item - 1] = 1;
        s.effects++;
      }
      if (check.result === "absent") counts[item - 1] = 0;
      log.push({
        index: target,
        delivery: 1,
        item,
        attempt: 0,
        at: check.at,
        outcome: check.result === "unknown" ? "unresolved" : check.result,
        effect,
        duplicate: false,
      });
    }
  }
  const unresolved = counts.filter((n) => n === null).length;
  const held = retryScope === "all" && unresolved > 0;
  // Never send an unresolved item again, even with a provider key. A whole
  // batch must wait. A selective retry can repair confirmed gaps independently.
  if (!held && (retries ?? node.retries) > 0) {
    for (let item = 1; item <= items; item++) {
      if (retryScope === "all" || counts[item - 1] === 0) attempt(item, 2);
    }
  }
  s.retries = Number(s.attempts > items);
  const missing = counts.filter((n) => n === 0).length;
  s.failures = Number(unresolved > 0 || missing > 0);
  const batch = {
    items,
    failItems,
    lostItems,
    timeoutItems,
    unresolved,
    held,
    failItem: failItems.length === 1 ? failItems[0] : null,
    retryScope,
    firstSucceeded,
    retried: s.attempts - items,
    keyed,
    counts,
    missing,
    passed: counts.every((n) => n === 1),
  };
  const findings = [];
  function note(code, severity, title, detail, tip) {
    findings.push({ index: target, code, severity, title, detail, tip });
  }
  if (unresolved)
    note(
      "review",
      "warning",
      "Manual review required",
      unresolved +
        (unresolved === 1 ? " item remains" : " items remain") +
        " unknown after three checks. " +
        (held ? "The whole batch is on hold." : "These items are excluded from retry."),
      "Use the check history to reconcile each operation. Do not retry an unknown write.",
    );
  if (s.duplicates)
    note(
      "duplicate",
      "high",
      "Retry succeeded with duplicate effects",
      s.duplicates +
        (s.duplicates === 1 ? " item" : " items") +
        " had already completed before the whole batch ran again.",
      "Retry only confirmed rejections or verify that the provider honors stable per-item keys.",
    );
  if (missing)
    note(
      "missing",
      "warning",
      missing === 1 ? "One effect missing" : missing + " effects missing",
      (missing === 1 ? "Item " + (counts.indexOf(0) + 1) + " has" : missing + " items have") +
        " no confirmed effect. " +
        (held ? "The whole batch is on hold." : "No retries were available."),
      "Confirm which items failed before allowing a retry.",
    );
  if (node.key && !keyed)
    note(
      "key",
      "warning",
      "Item key not established",
      "This key does not identify a synthetic item. No suppression is assumed.",
      "Use a separate stable key per item. A shared key may also suppress distinct items.",
    );
  if (keyed)
    note(
      "key",
      "info",
      "Per-item protection assumed",
      "The provider is assumed to honor one stable Idempotency-Key per synthetic item.",
      "Verify key uniqueness, retention and payload matching with your provider.",
    );
  note(
    "batch",
    "info",
    "Single action only",
    "Rejections occur before the effect. A lost reply follows a completed action. A timeout needs a status check.",
    "Check the actual retry scope and partial failures of your node and provider.",
  );
  findings.push(...assumptions);
  const { attempts, effects, duplicates, protected: protectedCount, failures } = s;
  return {
    mode: "batch",
    start: route.start,
    target,
    retries,
    batch,
    ...(reconciliations.length ? { reconciliations } : {}),
    stats,
    log,
    findings,
    traversed: [],
    totals: {
      nodes: stats.length,
      reached: 1,
      deliveries: 1,
      attempts,
      effects,
      duplicates,
      retries: s.retries,
      protected: protectedCount,
      failures,
    },
  };
}
