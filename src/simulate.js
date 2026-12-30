import { acceptance, checkExpectations } from "./acceptance.js";
import { simulateBatch } from "./batch.js";
import { recover, isRecovery, recoveryModes, recoveryLabels } from "./recovery.js";
import { evaluateCondition, isObject, matchNode, resolve } from "./workflow.js";

export const scenarios = {
  ...recoveryModes,
  acceptance: [
    "Effect acceptance test",
    "Compare sequential and concurrent deliveries. Test a failure and a lost reply at one step.",
  ],
  batch: ["Partial batch failure", "Test rejections, lost replies and timeouts at one action."],
  normal: ["Normal run", "Deliver the event once. Every service responds."],
  replay: ["Duplicate event", "Deliver the same event twice, including its original identifiers."],
  lost: ["Lost response", "The service completes the first action, but the reply never arrives."],
  transient: [
    "Temporary failure",
    "The first attempt fails before any change. A retry can recover.",
  ],
  outage: ["Service outage", "The selected service fails before every attempt."],
};
export const injects = (mode) => ["lost", "transient", "outage"].includes(mode);
export const targets = (flow) =>
  flow.nodes.filter((n) => !n.disabled && (n.effect || n.kind === "read"));
export const effects = {
  charge: "charge",
  email: "email",
  message: "message",
  write: "data write",
  request: "API change",
};
export const outcomes = {
  ...recoveryLabels,
  success: "Completed",
  failed: "Service failure",
  lost: "Response lost",
  timedOut: "Timed out · effect unknown",
  protected: "Repeat suppressed",
  skipped: "Disabled · passed through",
  yes: "True branch",
  no: "False branch",
  uncertain: "All possible branches",
  passthrough: "Assumed pass-through",
};

function settings(flow, options) {
  const { mode = "normal", start = flow.starts[0].index, retries = null, event = {} } = options;
  if (!Object.hasOwn(scenarios, mode)) throw Error("Unknown scenario.");
  if (!flow.starts.some((n) => n.index === start)) throw Error("Select an enabled entry point.");
  const pool = targets(flow);
  const target = injects(mode) ? (options.target ?? pool[0]?.index) : null;
  if (injects(mode) && !pool.some((n) => n.index === target))
    throw Error("Select an enabled service node for this scenario.");
  if (retries !== null && (!Number.isInteger(retries) || retries < 0 || retries > 4))
    throw Error("Retries must be an integer from 0 to 4.");
  if (!isObject(event)) throw Error("Test input must be a JSON object.");
  return { mode, start, target, retries: target === null ? null : retries, event };
}

// A delivery is one possible walk through the DAG. Model each service attempt
// separately so a completed action can survive a lost acknowledgement.
export function simulate(flow, options = {}) {
  const config = settings(flow, options);
  const { mode, start, target, retries, event } = config;
  if (mode === "acceptance") {
    const route = simulate(flow, { mode: "normal", start, event });
    return acceptance(flow, options, route, (index) =>
      simulate(flow, { mode: "outage", target: index, retries: 0, start, event }),
    );
  }
  if (
    isRecovery(mode) ||
    (mode === "replay" && options.journal !== undefined && options.journal !== "off")
  ) {
    const route = simulate(flow, { mode: "normal", start, event });
    return recover(flow, options, route);
  }
  const stats = flow.nodes.map((n) => ({
    index: n.index,
    kind: n.kind,
    visits: 0,
    attempts: 0,
    effects: 0,
    duplicates: 0,
    protected: 0,
    failures: 0,
    retries: 0,
  }));
  if (mode === "batch") {
    const route = simulate(flow, { mode: "normal", start, event });
    return simulateBatch(flow, options, route, stats);
  }
  const log = [],
    findings = [],
    traversed = new Set();
  const issued = new Set();
  function note(index, code, severity, title, detail, tip) {
    const key = index + "/" + code;
    if (issued.has(key)) return;
    issued.add(key);
    findings.push({ index, code, severity, title, detail, tip });
  }
  for (const detail of flow.notes)
    note(
      null,
      detail,
      "info",
      "Routing assumption",
      detail,
      "Check the entry point and connections before relying on this result.",
    );
  const deliveries = mode === "replay" ? 2 : 1;
  for (let delivery = 1; delivery <= deliveries; delivery++) {
    const active = new Set([start]);
    for (const index of flow.order) {
      if (!active.has(index)) continue;
      const n = flow.nodes[index],
        s = stats[index];
      const record = (attempt, outcome, effect = false, duplicate = false) =>
        log.push({ index, delivery, attempt, outcome, effect, duplicate });
      let port = 0;
      if (n.disabled) record(0, "skipped");
      else {
        s.visits++;
        if (n.kind === "unknown" || ["set", "editfields", "merge", "wait"].includes(n.type)) {
          note(
            index,
            "unmodeled",
            "info",
            "Step approximated",
            "This step passes the original event through. Its code, timing and data changes are not evaluated.",
            "Review downstream assumptions with a representative test event.",
          );
        }
        if (n.incoming.length > 1)
          note(
            index,
            "join",
            "info",
            "Paths converge",
            "Multiple incoming paths count as one visit per delivery.",
            "Verify merge behavior and item counts in a test instance.",
          );
        if (n.kind === "condition") {
          const value = evaluateCondition(n.condition, event);
          port = value === null ? null : value ? 0 : 1;
          record(1, value === null ? "uncertain" : value ? "yes" : "no");
          s.attempts++;
          if (value === null)
            note(
              index,
              "condition",
              "warning",
              "Unresolved condition",
              "All connected outcomes are included as possibilities. They may be mutually exclusive.",
              "Check the input fields and supported IF operators.",
            );
        } else {
          const affected = target === index;
          const budget = affected ? (retries ?? n.retries) : 0;
          const key = resolve(n.key, event);
          const guarded = typeof key === "string" ? !!key.trim() : Number.isFinite(key);
          if (n.key)
            note(
              index,
              "key",
              "info",
              guarded ? "Key protection assumed" : "Missing idempotency value",
              guarded
                ? "The model assumes the service honors the same event-derived Idempotency-Key on each attempt."
                : "The event has no usable key value. The model counts all completed actions.",
              "Confirm that the provider honors this header and that the key is stable and unique per operation.",
            );
          let failed = false;
          for (let attempt = 1; attempt <= budget + 1; attempt++) {
            s.attempts++;
            if (attempt > 1) s.retries++;
            const lost = affected && mode === "lost" && attempt === 1;
            const rejected =
              affected && (mode === "outage" || (mode === "transient" && attempt === 1));
            const suppressed = n.effect && !rejected && guarded && s.effects > 0;
            const effect = n.effect && !rejected && !suppressed;
            const duplicate = effect && s.effects > 0;
            if (effect) s.effects++;
            if (duplicate) s.duplicates++;
            if (suppressed) s.protected++;
            failed = lost || rejected;
            record(
              attempt,
              rejected
                ? "failed"
                : lost
                  ? "lost"
                  : suppressed
                    ? "protected"
                    : n.kind === "unknown"
                      ? "passthrough"
                      : "success",
              effect,
              duplicate,
            );
            if (!failed) break;
          }
          if (failed) {
            s.failures++;
            const continued = n.onError !== "stop";
            note(
              index,
              "failure",
              "warning",
              continued ? "Failure routed onward" : "Branch stopped",
              (mode === "lost" && n.effect
                ? "The action completed, but its response was lost. "
                : "No successful response was received. ") +
                (continued
                  ? "The node continues via its configured output."
                  : "No downstream steps run on this branch."),
              "Reconcile the service state before replaying this event.",
            );
            if (!continued) continue;
            port = n.onError === "error" ? 1 : 0;
          } else if (n.outgoing.some((e) => e.port > 0) && n.onError !== "error") {
            port = null;
            note(
              index,
              "outputs",
              "warning",
              "Output selection unknown",
              "All possible outputs are included in this run.",
              "Check the routing rules. Some paths may be mutually exclusive.",
            );
          }
        }
      }
      for (const edge of n.outgoing) {
        if (port !== null && edge.port !== port) continue;
        traversed.add(edge.index);
        active.add(edge.to);
      }
    }
  }
  if (target !== null && !stats[target].visits)
    note(
      target,
      "unreached",
      "warning",
      "Fault was not injected",
      "The selected service was never reached.",
      "Check the entry point, branch conditions and test event.",
    );
  for (const s of stats) {
    if (!s.duplicates) continue;
    const label = effects[s.kind];
    note(
      s.index,
      "duplicate",
      "high",
      "Possible duplicate " + label,
      s.effects +
        " " +
        {
          charge: "charges",
          email: "emails",
          message: "messages",
          write: "data writes",
          request: "API changes",
        }[s.kind] +
        " were simulated for one event. " +
        (mode === "lost"
          ? "The first action completed before the response was lost."
          : "The same event was delivered twice."),
      s.kind === "charge"
        ? "Use a stable idempotency key per order and verify the payment status before retrying."
        : "Deduplicate by event ID or use an upsert before repeating this operation.",
    );
  }
  const severity = { high: 0, warning: 1, info: 2 };
  findings.sort((a, b) => severity[a.severity] - severity[b.severity]);
  const totals = {
    nodes: flow.nodes.length,
    reached: stats.filter((s) => s.visits).length,
    deliveries,
  };
  for (const k of ["attempts", "effects", "duplicates", "retries", "protected", "failures"])
    totals[k] = stats.reduce((v, s) => v + s[k], 0);
  return { mode, start, target, retries, totals, stats, log, findings, traversed: [...traversed] };
}

export function compare(flow, other, options = {}) {
  const before = simulate(flow, options);
  const mapped = (i) => (i === null ? null : matchNode(flow.nodes[i], other)?.index);
  const start = mapped(before.start),
    target = mapped(before.target);
  if (start === undefined || target === undefined)
    throw Error(
      "Entry point or target missing in the second workflow. Use matching IDs or names, or choose another scenario.",
    );
  const after = simulate(other, { ...options, start, target });
  const used = new Set();
  const pairs = flow.nodes.map((n) => {
    const alt = matchNode(n, other);
    if (alt && used.has(alt.index)) throw Error("Ambiguous node match. Check IDs and names.");
    if (alt) used.add(alt.index);
    return [n.index, alt?.index ?? null];
  });
  for (const n of other.nodes) if (!used.has(n.index)) pairs.push([null, n.index]);
  if (before.acceptance) checkExpectations(before.acceptance, after.acceptance, pairs);
  return {
    before,
    after,
    pairs,
    delta: Object.fromEntries(
      Object.keys(before.totals).map((k) => [k, after.totals[k] - before.totals[k]]),
    ),
  };
}
