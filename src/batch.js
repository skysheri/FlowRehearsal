// The ordinary walk only selects a reachable action. A batch models that action
// in isolation, with synthetic item numbers and no imported per-item data.
export function simulateBatch(flow, options, route, stats) {
  const { items = 50, retryScope = "all", retries = null } = options;
  if (!Number.isInteger(items) || items < 2 || items > 200)
    throw Error("Batch size must be an integer from 2 to 200.");
  const { failItem = Math.min(33, items) } = options;
  if (!Number.isInteger(failItem) || failItem < 1 || failItem > items)
    throw Error("Choose a rejected item from 1 to the batch size.");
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
    const rejected = pass === 1 && item === failItem;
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
  // A single pre-effect failure clears on the next pass, even with budget left.
  if ((retries ?? node.retries) > 0) {
    s.retries = 1;
    if (retryScope === "failed") attempt(failItem, 2);
    else for (let item = 1; item <= items; item++) attempt(item, 2);
  } else s.failures = 1;
  const missing = counts.filter((n) => n === 0).length;
  const batch = {
    items,
    failItem,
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
      "One effect missing",
      "Item " + failItem + " was rejected before the action. No retries were available.",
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
    "One synthetic item gets a 503 before its effect. All others complete on the first pass.",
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
