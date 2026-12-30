import { recover, defaultTarget } from "./recovery.js";

// Project completed simulations into a read-only incident record. No
// workflow object, input payload or delivery function enters this layer.
function observe(run, stopped, executionRef) {
  const { target, stats } = run;
  const step = stats[target];
  const review =
    run.reconciliations?.some((r) => r.index === target && r.decision === "manual") ?? false;
  return {
    workflowRef: "workflow-1",
    eventRef: "event-1",
    executionRef,
    index: target,
    state: state(run, target),
    errorTrigger: stopped && step.failures > 0,
    manualReview: review,
    attempts: step.attempts,
    retries: step.retries,
    replayed: false,
  };
}

function state(run, index) {
  const s = run.stats[index];
  if (s.failures) return "failed";
  if (s.effects) return "done";
  if (s.attempts) return "unknown";
  return "not reached";
}

export function acceptance(flow, options, route, simulateOutage) {
  if (route.findings.some((f) => ["condition", "outputs"].includes(f.code)))
    throw Error("Resolve the uncertain route before checking exact effect counts.");
  const { event, journal = "atomic" } = options;
  const replay = (mode, extra = {}) => recover(flow, { mode, event, journal, ...extra }, route);
  // Each experiment starts with an empty journal and a fresh provider.
  const sequential = replay("replay").recovery;
  const { recovery: concurrent, ...result } = replay("concurrent");
  const expected = concurrent.checks.map((c) => flow.nodes[c.index]);
  const target = options.target ?? defaultTarget(expected, "acceptance");
  if (!expected.some((n) => n.index === target))
    throw Error("Choose a reachable side effect for the fault checks.");
  const outage = simulateOutage(target);
  const held = replay("unknown", { target, lookup: "unknown", age: 30, timeout: 30, retries: 1 });
  const failure = observe(outage, flow.nodes[target].onError === "stop", "outage-1");
  const unknown = observe(held, false, "lost-reply-1");
  const steps = expected.map(({ index, kind }, i) => ({
    index,
    kind,
    expected: concurrent.checks[i].expected,
    sequential: sequential.checks[i].count,
    concurrent: concurrent.checks[i].count,
    failure: state(outage, index),
    unknown: state(held, index),
  }));
  const replaySummary = (r) => ({ passed: r.passed, statuses: r.responses.map((d) => d.status) });
  const failurePassed =
    failure.errorTrigger && failure.attempts === 1 && outage.stats[target].effects === 0;
  const unknownPassed =
    unknown.state === "unknown" &&
    unknown.manualReview &&
    unknown.attempts === 1 &&
    unknown.retries === 0 &&
    held.reconciliations[0].checks.length === 3 &&
    held.recovery.responses[1].status === 503;
  const passed = sequential.passed && concurrent.passed && failurePassed && unknownPassed;
  if (!failurePassed || !unknownPassed)
    result.findings.unshift({
      index: target,
      code: "containment",
      severity: "warning",
      title: "Check failure handling",
      detail: !failurePassed
        ? "The failure did not stop the workflow. A continued error can bypass the Error Trigger."
        : "The unknown result was not held for review.",
      tip: "Check error routing and arrange a separate alert or manual review before any retry.",
    });
  return {
    ...result,
    mode: "acceptance",
    target,
    acceptance: {
      passed,
      journal,
      steps,
      sequential: replaySummary(sequential),
      concurrent: replaySummary(concurrent),
      failure: { ...failure, passed: failurePassed },
      unknown: { ...unknown, passed: unknownPassed },
    },
    reconciliations: held.reconciliations,
  };
}

export function checkExpectations(before, after, pairs) {
  const expected = new Map(after.steps.map((s) => [s.index, s.kind]));
  const mapped = new Map(pairs);
  if (
    before.steps.length !== after.steps.length ||
    before.steps.some((s) => expected.get(mapped.get(s.index)) !== s.kind)
  )
    throw Error(
      "Acceptance checks need the same reachable effects in both versions. Review added, removed or changed actions in a normal comparison.",
    );
}
