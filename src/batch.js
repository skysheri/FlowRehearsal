// Normalize once so the order of the input list never changes delivery order.
function rejectedItems(items, { failItem, failItems }) {
  if (failItem !== undefined && failItems !== undefined)
    throw Error("Choose either a single rejected item or a list.");
  const invalid =
    "Choose distinct rejected items from 1 to the batch size. Use numbers or ranges, e.g. 2,5-7.";
  const selected = new Set();
  function add(item) {
    if (!Number.isInteger(item) || item < 1 || item > items || selected.has(item))
      throw Error(invalid);
    selected.add(item);
  }
  if (failItems === undefined) add(failItem === undefined ? Math.min(33, items) : failItem);
  else if (Array.isArray(failItems) && failItems.length && failItems.length <= items) {
    for (const item of failItems) add(item);
  } else if (typeof failItems === "string" && failItems.length <= 1200) {
    for (const part of failItems.split(",")) {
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
  const failItems = rejectedItems(items, options);
  const rejectedOnFirstPass = new Set(failItems);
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
  const log = [];
  const s = stats[target];
  s.visits = 1;
  function attempt(item, pass) {
    const rejected = pass === 1 && rejectedOnFirstPass.has(item);
    const repeat = counts[item - 1] > 0;
    const suppressed = keyed && repeat;
    const effect = !rejected && !suppressed;
    const duplicate = effect && repeat;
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
      outcome: rejected ? "failed" : suppressed ? "protected" : "success",
      effect,
      duplicate,
    });
  }
  for (let item = 1; item <= items; item++) attempt(item, 1);
  const firstSucceeded = s.effects;
  // Every pre-effect rejection clears on the next pass, even with budget left.
  if ((retries ?? node.retries) > 0) {
    s.retries = 1;
    for (let item = 1; item <= items; item++)
      if (retryScope === "all" || rejectedOnFirstPass.has(item)) attempt(item, 2);
  } else s.failures = 1;
  const missing = counts.filter((n) => n === 0).length;
  const batch = {
    items,
    failItems,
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
      (missing === 1 ? "Item " + failItems[0] + " was" : missing + " items were") +
        " rejected before the action. No retries were available.",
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
    (failItems.length === 1
      ? "One synthetic item gets"
      : failItems.length + " synthetic items get") +
      " a 503 before completion. All other items succeed on the first pass.",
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
