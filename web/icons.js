import {
  Activity,
  CreditCard,
  Pause,
  ArrowLeftRight,
  ArrowRight,
  BookOpen,
  Braces,
  Check,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CirclePlay,
  CircleHelp,
  CircleX,
  Clock,
  CloudOff,
  Code,
  Columns2,
  Copy,
  Database,
  Download,
  Ellipsis,
  FileDown,
  FileJson,
  FileText,
  GitBranch,
  Globe,
  History,
  Info,
  Layers,
  List,
  ListChecks,
  LockKeyhole,
  Mail,
  Maximize,
  Minus,
  MousePointer2,
  Network,
  PanelTop,
  Play,
  Plus,
  RefreshCw,
  Repeat2,
  RotateCcw,
  Scan,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Split,
  TriangleAlert,
  Upload,
  Webhook,
  Workflow,
  X,
  Zap,
} from "lucide";

const shapes = {
  Activity,
  CreditCard,
  Pause,
  ArrowLeftRight,
  ArrowRight,
  BookOpen,
  Braces,
  Check,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CirclePlay,
  CircleHelp,
  CircleX,
  Clock,
  CloudOff,
  Code,
  Columns2,
  Copy,
  Database,
  Download,
  Ellipsis,
  FileDown,
  FileJson,
  FileText,
  GitBranch,
  Globe,
  History,
  Info,
  Layers,
  List,
  ListChecks,
  LockKeyhole,
  Mail,
  Maximize,
  Minus,
  MousePointer2,
  Network,
  PanelTop,
  Play,
  Plus,
  RefreshCw,
  Repeat2,
  RotateCcw,
  Scan,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Split,
  TriangleAlert,
  Upload,
  Webhook,
  Workflow,
  X,
  Zap,
};
export function icon(name, size = 17) {
  const shape = shapes[name];
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">${shape
    .map(
      ([tag, attr]) =>
        "<" +
        tag +
        " " +
        Object.entries(attr)
          .map(([k, v]) => k + '="' + v + '"')
          .join(" ") +
        "/>",
    )
    .join("")}</svg>`;
}
export const escape = (v) =>
  String(v).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
const services = {
  webhook: ["Webhook", "Webhook", "#ee4b72"],
  trigger: ["Trigger", "Zap", "#ca6e18"],
  condition: ["Condition", "Split", "#129060"],
  transform: ["Data", "Braces", "#6749de"],
  read: ["Read", "Search", "#207db2"],
  http: ["HTTP Request", "Globe", "#5465ca"],
  database: ["Database", "Database", "#267cdb"],
  email: ["Email", "Mail", "#db4e41"],
  message: ["Message", "Mail", "#34a387"],
  unknown: ["Unmodeled", "Code", "#647086"],
  stripe: ["Stripe"],
  gmail: ["Gmail"],
  slack: ["Slack"],
};
const brands = {
  stripe:
    '<rect x="1" y="1" width="38" height="38" rx="10" fill="#6657f5"/><path fill="white" d="M27.3 10.1a18 18 0 0 0-7.1-1.4c-5.3 0-8.8 2.8-8.8 7.3 0 7 10.1 5.9 10.1 8.9 0 1.1-.9 1.6-2.6 1.6-2.4 0-5.4-1.1-7.4-2.3v6a18 18 0 0 0 7.4 1.6c5.4 0 9.1-2.7 9.1-7.4 0-7.6-10.2-6.2-10.2-9.1 0-1 .9-1.5 2.5-1.5 2.4 0 5.1.8 7 1.9z"/>',
  gmail:
    '<path fill="#4285f4" d="M2 12v20q0 2 3 2h5V17z"/><path fill="#34a853" d="M38 12v20q0 2-3 2h-5V17z"/><path fill="#ea4335" d="m10 9 10 7.5L30 9v9L20 25.5 10 18z"/><path fill="#fbbc04" d="M30 9l3-2.2Q38 4 38 10v3l-8 6z"/><path fill="#c5221f" d="M10 9 7 6.8Q2 4 2 10v3l8 6z"/>',
  slack: ["#36c5f0", "#2eb67d", "#ecb22e", "#e01e5a"]
    .map(
      (fill, i) =>
        `<g transform="rotate(${i * 90} 20 20)" fill="${fill}"><rect x="2" y="12" width="17" height="7" rx="3.5"/><path d="M19 10h-3.5a3.5 3.5 0 1 1 3.5-3.5Z"/></g>`,
    )
    .join(""),
};
export function service(n) {
  return n.icon === "database" && n.type === "postgres" ? "PostgreSQL" : services[n.icon][0];
}
export function logo(n, size = 35) {
  const [, shape, color] = services[n.icon];
  return brands[n.icon]
    ? `<svg width="${size}" height="${size}" viewBox="0 0 40 40" aria-hidden="true">${brands[n.icon]}</svg>`
    : `<span class="icon" style="color:${color}">${icon(shape, size)}</span>`;
}
