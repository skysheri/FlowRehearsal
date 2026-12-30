import { reconcile } from "./reconcile.js";
import { isObject, resolve } from "./workflow.js";

export const recoveryModes = {
  concurrent: [
    "Concurrent webhooks",
    "Start two deliveries together. Compare a separate check and insert with a single atomic claim.",
  ],
  resume: [
    "Interrupted delivery",
    "Stop just after the selected step finishes. Redeliver and check what still needs to run.",
  ],
  unknown: [
    "Unconfirmed action",
    "Lose the reply before recording completion. Check the provider before retrying.",
  ],
  changed: [
    "Changed payload",
    "Keep the event ID but change the selected step’s intended write. Check for a conflict.",
  ],
};
export const recoveryLabels = {
  empty: "Checked · no row",
  claim: "Claimed · started",
  busy: "Already processing · stop",
  done: "Already done · skip",
  stopped: "Delivery interrupted",
  unconfirmed: "Reply lost · unknown",
  waiting: "Within provider timeout",
  found: "Lookup · already applied",
  absent: "Lookup · not applied",
  unresolved: "Lookup · unknown",
  exhausted: "Retry budget exhausted",
  retry: "Retried with the same key",
  conflict: "Payload changed · stop",
};
export const isRecovery = (mode) => Object.hasOwn(recoveryModes, mode);
export function defaultTarget(nodes, mode) {
  const effects = nodes.filter((n) => n.effect && !n.disabled);
  if (mode === "acceptance")
    return (effects.find((n) => n.kind === "request") ?? effects[0])?.index;
  return ((mode === "resume" && effects.find((n) => n.kind === "write")) || effects[0])?.index;
}

export function revisedWrite(event) {
  return { ...event, simulatedRevision: [event.simulatedRevision ?? null, 2] };
}

// No expressions or node code are evaluated. The synthetic input stands in for
// the intended write. Keep an exact canonical comparison alongside a small,
// non-security fingerprint so a hash collision cannot authorize a skip.
function payload(value) {
  if (!isObject(value)) throw Error("The intended write must be a JSON object.");
  let text;
  try {
    text = JSON.stringify(value, (_, v) => {
      if (typeof v === "number" && !Number.isFinite(v)) throw Error();
      if (!isObject(v)) return v;
      return Object.fromEntries(
        Object.keys(v)
          .sort()
          .map((k) => [k, v[k]]),
      );
    });
  } catch {
    throw Error("Use a finite, shallow JSON object for the intended write.");
  }
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return { hash, text };
}

function interval(value, min) {
  if (!Number.isInteger(value) || value < min || value > 86400)
    throw Error("Use whole seconds up to 86400 and a positive timeout.");
  return value;
}

// Reuse the normal route, including disabled nodes and IF routing. Each
// generator yields at one precise boundary so CI can reproduce the race.
export function recover(flow, options, route) {
  const { mode, event = {}, journal = "atomic", lookup = "found" } = options;
  const concurrent = mode === "concurrent",
    unknown = mode === "unknown";
  const effects = route.log.filter((l) => flow.nodes[l.index].effect && l.outcome !== "skipped");
  const target =
    concurrent || mode === "replay"
      ? null
      : (options.target ??
        defaultTarget(
          effects.map((l) => flow.nodes[l.index]),
          mode,
        ));
  if (!effects.length)
    throw Error("No modeled side effects on this route. Check the test input and entry point.");
  if (target !== null && !effects.some((l) => l.index === target))
    throw Error("Choose a reachable side effect for the checkpoint.");
  if (!["atomic", "check"].includes(journal))
    throw Error("Choose atomic or check for the step journal.");
  if (!["found", "absent", "unknown"].includes(lookup))
    throw Error("Choose found, absent or unknown for the provider lookup.");
  const timeout = unknown ? interval(options.timeout ?? 30, 1) : 30;
  const age = unknown ? interval(options.age ?? 60, 0) : mode === "resume" ? 60 : 0;
  const retries = unknown ? (options.retries ?? flow.nodes[target].retries) : null;
  const initial = payload(event);
  const changed = mode === "changed" ? payload(options.replayPayload ?? revisedWrite(event)) : null;
  const id = event.eventId ?? event.body?.eventId;
  const eventId =
    (typeof id === "string" && id.trim() && id.length <= 512) || Number.isFinite(id)
      ? id
      : "synthetic-delivery";
  const reconciliations = [];
  let replayTime = age;
  const rows = new Map(),
    provider = new Set(),
    log = [],
    responses = [],
    findings = [...route.findings];
  const stats = route.stats.map((s) => ({ ...s, visits: 0, attempts: 0, effects: 0 }));
  function warn(index, code, title, detail, tip) {
    findings.unshift({ index, code, title, detail, tip, severity: "warning" });
  }
  function* deliver(delivery) {
    const reply = (status, message) => responses.push({ delivery, status, message });
    let ran = false;
    for (const entry of route.log) {
      const { index } = entry,
        n = flow.nodes[index],
        s = stats[index];
      const record = (outcome, attempt = 0, effect = false, duplicate = false) =>
        log.push({ index, delivery, outcome, attempt, effect, duplicate });
      if (!n.disabled) s.visits++;
      if (!n.effect || n.disabled) {
        s.attempts += entry.attempt;
        log.push({ ...entry, delivery });
        continue;
      }
      // The journal and modeled provider use exactly the same identity.
      const key = JSON.stringify([eventId, n.name]);
      const write = delivery === 2 && index === target && changed ? changed : initial;
      let row = rows.get(key);
      const lost = unknown && index === target && delivery === 1;
      let retry = false;
      if (row) {
        if (row.payload.hash !== write.hash || row.payload.text !== write.text) {
          record("conflict");
          warn(
            index,
            "payload",
            "Changed write blocked",
            "The same event and step now describe a different write.",
            "Review the change. Use a new operation ID for an intentional new effect.",
          );
          return reply(409, "Payload conflict");
        }
        if (row.state === "done") {
          s.protected++;
          record("done");
          continue;
        }
        if (concurrent) {
          s.protected++;
          record("busy");
          return reply(202, "Already processing");
        }
        if (age - row.attemptedAt < timeout) {
          record("waiting");
          warn(
            index,
            "waiting",
            "Still within timeout",
            "Completion is unknown. The original request may still be running.",
            "Reconcile after the provider timeout.",
          );
          return reply(503, "Awaiting reconciliation");
        }
        const history = reconcile(
          index,
          null,
          age,
          lookup,
          options.lookupAt === undefined ? 1 : options.lookupAt,
        );
        reconciliations.push(history);
        for (const check of history.checks) {
          record(
            check.result === "unknown" ? "unresolved" : check.result,
            0,
            check.result === "found",
          );
          log.at(-1).at = check.at;
          replayTime = check.at;
        }
        if (history.decision === "found") {
          s.effects++;
          provider.add(key);
          row.state = "done";
          s.protected++;
          continue;
        }
        if (lookup === "unknown" || row.remaining === 0) {
          if (!row.remaining && lookup === "absent") record("exhausted");
          warn(
            index,
            "unresolved",
            "Action needs review",
            lookup === "unknown"
              ? "Three checks were inconclusive. The step is held for manual review."
              : "No retries remain.",
            "Check the provider record before any further attempt.",
          );
          return reply(503, "Needs review");
        }
        row.remaining--;
        row.attemptedAt = replayTime;
        s.retries++;
        retry = true;
      } else {
        if (journal === "check") {
          record("empty");
          yield; // Both readers can see absence before either insert.
        }
        row = {
          state: "started",
          payload: write,
          attemptedAt: delivery === 1 || concurrent ? 0 : replayTime,
          remaining: index === target ? retries : null,
        };
        rows.set(key, row);
        record("claim");
        if (journal === "atomic") yield; // No scheduling point between check and insert.
      }
      ran = true;
      s.attempts++;
      const header = resolve(n.key, event);
      const keyed = typeof header === "string" ? !!header.trim() : Number.isFinite(header);
      const protectedCall = (keyed || (unknown && index === target)) && provider.has(key);
      const effect = lost ? null : !protectedCall;
      const duplicate = effect === true && s.effects > 0;
      if (effect) {
        s.effects++;
        provider.add(key);
      }
      if (protectedCall) s.protected++;
      if (duplicate) s.duplicates++;
      record(
        lost ? "unconfirmed" : protectedCall ? "protected" : retry ? "retry" : "success",
        retry ? 2 : 1,
        effect,
        duplicate,
      );
      if (lost) return reply(null, "Reply lost");
      row.state = "done";
      if (mode === "resume" && index === target && delivery === 1) {
        record("stopped");
        return reply(null, "Interrupted");
      }
    }
    reply(
      200,
      ran
        ? delivery === 2 && (mode === "resume" || unknown)
          ? "Resumed"
          : "Processed"
        : "Already processed",
    );
  }
  const first = deliver(1),
    second = deliver(2);
  if (concurrent) {
    let a, b;
    do {
      a = first.next();
      b = second.next();
    } while (!a.done || !b.done);
  } else {
    for (const job of [first, second])
      while (!job.next().done) {
        /* drain this delivery */
      }
  }
  responses.sort((a, b) => a.delivery - b.delivery);
  const checks = effects.map(({ index }) => {
    const row = rows.get(JSON.stringify([eventId, flow.nodes[index].name]));
    const count = stats[index].effects;
    const state = log.some((l) => l.index === index && l.outcome === "conflict")
      ? "conflict"
      : (row?.state ?? "missing");
    const pass = state === "done" && count === 1;
    return {
      index,
      kind: stats[index].kind,
      state,
      attemptedAt: row?.attemptedAt ?? null,
      remaining: row?.remaining ?? null,
      expected: 1,
      count,
      pass,
    };
  });
  const reply = responses[1];
  const acknowledged = reply.status >= 200 && reply.status < 300;
  const passed =
    acknowledged && checks.every((c) => c.pass) && !(concurrent && journal === "check");
  if (concurrent && journal === "check")
    warn(
      effects[0].index,
      "race",
      "Both deliveries claimed the same step",
      "Both reads saw an empty journal before either wrote a row.",
      "Use a unique event ID and step name with one conditional insert. Stop the losing delivery.",
    );
  for (const s of stats)
    if (s.duplicates)
      findings.unshift({
        index: s.index,
        severity: "high",
        code: "duplicate",
        title: "Duplicate effect",
        detail: "Both deliveries completed this action.",
        tip: "Use an atomic journal claim before the action.",
      });
  const totals = {
    nodes: stats.length,
    reached: stats.filter((s) => s.visits).length,
    deliveries: 2,
  };
  for (const k of ["attempts", "effects", "duplicates", "retries", "protected", "failures"])
    totals[k] = stats.reduce((v, s) => v + s[k], 0);
  const recovery = {
    journal,
    checks,
    responses,
    acknowledged,
    passed,
    ...(unknown ? { lookup, age, timeout } : {}),
  };
  return {
    mode,
    start: route.start,
    target,
    retries,
    totals,
    stats,
    log,
    findings,
    traversed: route.traversed.filter((i) => log.some((l) => l.index === flow.edges[i].to)),
    recovery,
    ...(reconciliations.length ? { reconciliations } : {}),
  };
}
