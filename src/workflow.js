// Reduce an n8n export to the fields the model needs. Never run expressions or code.
export const MAX_BYTES = 4 * 1024 * 1024;
export const KINDS = {
  trigger: "Trigger",
  condition: "Condition",
  transform: "Transform",
  read: "Read",
  charge: "Payment",
  email: "Email",
  message: "Message",
  write: "Data write",
  request: "API change",
  unknown: "Unmodeled",
};
export const isObject = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
const string = (v) => (typeof v === "string" ? v : "");
const array = (v) => (Array.isArray(v) ? v : []);
const baseType = (raw) => string(raw.type).split(".").pop().toLowerCase();
const readOperation =
  /^(get|list|search|read|select|fetch|lookup|find|count|retrieve|download|check|watch)/i;

export function parseJSON(text) {
  if (new TextEncoder().encode(text).length > MAX_BYTES)
    throw Error("File exceeds the 4 MiB limit.");
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw Error("Invalid JSON. Check for missing quotes, trailing commas or an incomplete export.");
  }
}

function classify(type, p) {
  const operation = string(p.operation);
  if (type.endsWith("trigger") || type === "webhook" || type === "start")
    return ["trigger", type === "webhook" ? "webhook" : "trigger"];
  if (type === "if" || type === "filter") return ["condition", "condition"];
  if (["noop", "set", "editfields", "merge", "wait", "respondtowebhook"].includes(type))
    return ["transform", "transform"];
  if (type === "httprequest") {
    const method = string(p.method ?? p.requestMethod ?? "GET").toUpperCase();
    if (["GET", "HEAD", "OPTIONS"].includes(method)) return ["read", "http"];
    if (!["POST", "PUT", "PATCH", "DELETE"].includes(method)) return ["unknown", "http"];
    try {
      const url = new URL(p.url);
      if (
        url.hostname === "api.stripe.com" &&
        method === "POST" &&
        /^\/v1\/(charges|payment_intents(?:\/[^/]+\/confirm)?)\/?$/.test(url.pathname)
      )
        return ["charge", "stripe"];
    } catch {
      /* Dynamic URLs remain generic. */
    }
    return ["request", "http"];
  }
  if (readOperation.test(operation)) return ["read", "read"];
  if (type === "stripe") {
    return ["charge", "paymentintent", "payment"].includes(string(p.resource).toLowerCase()) &&
      ["create", "capture", "confirm"].includes(operation)
      ? ["charge", "stripe"]
      : ["request", "stripe"];
  }
  if (["emailsend", "gmail", "microsoftoutlook", "sendgrid", "mailgun", "postmark"].includes(type))
    return ["email", type === "gmail" ? "gmail" : "email"];
  if (["slack", "discord", "telegram", "twilio", "whatsapp", "microsoftteams"].includes(type))
    return ["message", type === "slack" ? "slack" : "message"];
  if (
    [
      "postgres",
      "mysql",
      "microsoftsql",
      "sqlite",
      "mongodb",
      "googlesheets",
      "airtable",
      "notion",
      "redis",
      "supabase",
      "hubspot",
      "salesforce",
    ].includes(type)
  )
    return /^(executeQuery|execute|aggregate)$/i.test(operation)
      ? ["unknown", "database"]
      : ["write", "database"];
  return ["unknown", "unknown"];
}

const pathExpression = /^=?\s*\{\{\s*\$json((?:\.[A-Za-z_][\w]*){1,12})\s*\}\}\s*$/;
function operand(value) {
  if (typeof value === "string") {
    const parts = value.length <= 512 && value.match(pathExpression);
    if (parts) return { path: parts[1].slice(1).split(".") };
    if (value.includes("{{") || value.startsWith("=") || value.length > 1024) return null;
  }
  return value === null || ["boolean", "number", "string"].includes(typeof value)
    ? { value }
    : null;
}

function conditionSpec(p) {
  const c = p.conditions;
  const rules = array(c?.conditions);
  if (!rules.length || rules.length > 20) return null;
  return {
    any: c.combinator === "or",
    tests: rules.map((rule) => ({
      left: operand(rule?.leftValue),
      right: operand(rule?.rightValue),
      op: string(rule?.operator?.operation),
      type: string(rule?.operator?.type),
    })),
  };
}

export function resolve(value, event) {
  if (!value) return undefined;
  if (!value.path) return value.value;
  let result = event;
  for (const key of value.path) {
    if (!isObject(result) || !Object.hasOwn(result, key)) return undefined;
    result = result[key];
  }
  return result;
}

export function evaluateCondition(spec, event) {
  if (!spec) return null;
  const results = spec.tests.map(({ left, right, op, type }) => {
    if (!left) return null;
    const a = resolve(left, event),
      b = resolve(right, event);
    if (op === "exists") return a != null;
    if (op === "notExists") return a == null;
    if (op === "empty") return a == null || a === "";
    if (op === "notEmpty") return a != null && a !== "";
    if (a == null || (type && typeof a !== type)) return null;
    if (typeof a === "boolean" && (op === "true" || op === "false")) return a === (op === "true");
    if (b == null || typeof a !== typeof b) return null;
    if (op === "equals") return a === b;
    if (op === "notEquals") return a !== b;
    if (typeof a !== "number") return null;
    return { gt: a > b, gte: a >= b, lt: a < b, lte: a <= b }[op] ?? null;
  });
  const deciding = spec.any;
  return results.includes(deciding) ? deciding : results.includes(null) ? null : !deciding;
}

function keyPath(p) {
  if (p.sendHeaders !== true) return null;
  const header = array(p.headerParameters?.parameters).find(
    (h) => string(h?.name).trim().toLowerCase() === "idempotency-key",
  );
  const field = operand(header?.value);
  return field?.path ? field : null;
}

// Editor downloads are objects. CLI exports can wrap even a single workflow
// in an array. Keep indices explicit and never combine graphs from a backup.
export function workflowList(raw) {
  const list = Array.isArray(raw) ? raw : [raw];
  if (!list.length || list.length > 1000)
    throw Error("Choose an export with 1 to 1,000 workflows.");
  for (const entry of list)
    if (!isObject(entry) || !Array.isArray(entry.nodes) || !isObject(entry.connections))
      throw Error("Choose an n8n workflow or a list of workflows with nodes and connections.");
  return list;
}

export function selectWorkflow(raw, index) {
  const list = workflowList(raw);
  if (index === undefined && list.length > 1)
    throw Error("Multiple workflows found. Choose a one-based workflow index.");
  const number = index === undefined ? 1 : index;
  if (!Number.isInteger(number) || number < 1 || number > list.length)
    throw Error("Workflow index is outside the export.");
  return list[number - 1];
}

export function prepare(input) {
  const raw = selectWorkflow(input);
  if (!raw.nodes.length) throw Error("Choose a workflow with at least one node.");
  if (raw.nodes.length > 300) throw Error("This version supports up to 300 nodes.");
  const byName = new Map(),
    ids = new Set(),
    notes = new Set();
  const nodes = [];
  for (const item of raw.nodes) {
    if (
      !isObject(item) ||
      !string(item.name).trim() ||
      !string(item.type).trim() ||
      item.name.length > 240
    )
      throw Error("Every node needs a type and a name of 1–240 characters.");
    if (byName.has(item.name)) throw Error("Duplicate node names prevent reliable routing.");
    const type = baseType(item);
    if (type === "stickynote") continue;
    const p = isObject(item.parameters) ? item.parameters : {};
    const [kind, icon] = classify(type, p);
    const id = string(item.id);
    if (id && ids.has(id)) throw Error("Duplicate node IDs prevent reliable comparison.");
    if (id) ids.add(id);
    const index = nodes.length;
    byName.set(item.name, index);
    nodes.push({
      index,
      name: item.name,
      id,
      type,
      kind,
      icon,
      disabled: item.disabled === true,
      effect: ["charge", "email", "message", "write", "request"].includes(kind),
      retries:
        item.retryOnFail === true
          ? Math.min(4, Math.max(1, (Number.isInteger(item.maxTries) ? item.maxTries : 3) - 1))
          : 0,
      onError:
        item.onError === "continueErrorOutput"
          ? "error"
          : item.continueOnFail === true || item.onError === "continueRegularOutput"
            ? "continue"
            : "stop",
      key: type === "httprequest" ? keyPath(p) : null,
      condition: kind === "condition" ? conditionSpec(p) : null,
      incoming: [],
      outgoing: [],
      rank: 0,
    });
  }
  if (!nodes.length) throw Error("No workflow steps found.");
  const edges = [];
  for (const [source, outputs] of Object.entries(raw.connections)) {
    if (!byName.has(source) || !isObject(outputs))
      throw Error("Unknown connection source or invalid connection structure.");
    if (Object.keys(outputs).some((key) => key !== "main"))
      notes.add("Only main connections are modeled. Auxiliary connections were ignored.");
    if (!Object.hasOwn(outputs, "main")) continue;
    if (!Array.isArray(outputs.main)) throw Error("Expected an array of main outputs.");
    outputs.main.forEach((group, port) => {
      if (group === null) return;
      if (!Array.isArray(group)) throw Error("Invalid output group.");
      for (const link of group) {
        if (!byName.has(link?.node)) throw Error("A connection points to a missing node.");
        if (edges.length >= 1200) throw Error("This version supports up to 1,200 connections.");
        const edge = {
          index: edges.length,
          from: byName.get(source),
          to: byName.get(link.node),
          port,
        };
        edges.push(edge);
        nodes[edge.from].outgoing.push(edge);
        nodes[edge.to].incoming.push(edge);
      }
    });
  }

  // Kahn's algorithm gives us a drawing order and a hard limit on visits per delivery.
  const degrees = nodes.map((n) => n.incoming.length);
  const order = nodes.filter((n) => !degrees[n.index]).map((n) => n.index);
  for (const index of order) {
    for (const { to } of nodes[index].outgoing) {
      nodes[to].rank = Math.max(nodes[to].rank, nodes[index].rank + 1);
      if (--degrees[to] === 0) order.push(to);
    }
  }
  if (order.length !== nodes.length)
    throw Error("Loops are not supported. Export an acyclic section to rehearse it.");
  let starts = nodes.filter((n) => n.kind === "trigger" && !n.disabled);
  if (!starts.length) {
    starts = nodes.filter((n) => !n.incoming.length && !n.disabled);
    if (!starts.length) throw Error("No enabled entry node found.");
    notes.add("No enabled trigger found. The run starts from an enabled root node.");
  }
  if (starts.length > 1) notes.add("Only the selected entry point receives the test event.");
  return {
    name: string(raw.name).trim().slice(0, 200) || "Untitled workflow",
    nodes,
    edges,
    order,
    starts,
    notes: [...notes],
  };
}

export function matchNode(node, other) {
  return (
    (node.id && other.nodes.find((n) => n.id === node.id)) ||
    other.nodes.find((n) => n.name === node.name)
  );
}
