// These are synthetic seconds and run-local references. No event data, header
// value, clock, timer or provider is involved in a status check.
export function reconcile(index, item, firstAt, result, lookupAt) {
  if (!["found", "absent", "unknown"].includes(result))
    throw Error("Choose found, absent or unknown for the provider lookup.");
  if (!Number.isInteger(lookupAt) || lookupAt < 1 || lookupAt > 3)
    throw Error("Choose provider check 1, 2 or 3.");
  const checks = [];
  for (const delay of [0, 20, 60]) {
    const outcome = checks.length + 1 === lookupAt ? result : "unknown";
    checks.push({ at: firstAt + delay, result: outcome });
    if (outcome !== "unknown") break;
  }
  const final = checks.at(-1).result;
  return {
    index,
    item,
    eventRef: "event-1",
    keyRef: "event-1/step-" + (index + 1) + (item === null ? "" : "/item-" + item),
    checks,
    decision: final === "unknown" ? "manual" : final,
  };
}

export const lookupLabels = {
  unknown: "Unknown",
  found: "Already applied",
  absent: "Confirmed absent",
};
