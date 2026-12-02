/** Activity events read from transcripts (shared by the providers and activity.mjs). */

const SPAWN_TOOLS = /^(agent|task|invoke_subagent|spawn_agent|spawn_subagent|delegate|run_subagent)$/i;
const DETAIL_KEYS = ["description", "toolSummary", "command", "CommandLine", "cmd", "file_path", "Path", "path",
  "AbsolutePath", "TargetFile", "pattern", "query", "Query", "url", "Url", "prompt", "Prompt", "skill", "message"];

// what the dashboard shows when a feed line is expanded: line breaks kept, capped so the live payload stays small
const FULL_TEXT = 12_000;
const FULL_ARGS = 4_000;
const cap = (s, n) => (s.length > n ? s.slice(0, n) + `\n… (+${s.length - n} characters in the transcript)` : s);

export const squash = (s, n = 220) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n - 1) + "…" : t;
};

/** Tool arguments that some agents store as JSON strings ("\"pro\"") → plain values. */
function unwrap(v) {
  if (typeof v !== "string") return v;
  const s = v.trim();
  if (!(s.startsWith('"') || s.startsWith("{") || s.startsWith("["))) return v;
  try {
    return JSON.parse(s);
  } catch {
    return v;
  }
}

/** One line describing a tool call: the most telling argument (command, file, description…). */
export function describeTool(name, args) {
  let a = unwrap(args);
  if (typeof a === "string") return squash(a);
  if (!a || typeof a !== "object") return "";
  a = Object.fromEntries(Object.entries(a).map(([k, v]) => [k, unwrap(v)]));
  const parts = [];
  for (const k of DETAIL_KEYS) {
    if (a[k] === undefined || a[k] === null || a[k] === "") continue;
    parts.push(typeof a[k] === "string" ? a[k] : JSON.stringify(a[k]));
    if (parts.length === 2) break;
  }
  if (!parts.length) {
    const first = Object.values(a).find((v) => typeof v === "string" && v.trim());
    if (first) parts.push(first);
  }
  return squash(parts.join(" — "));
}

/** Every argument of a tool call, one per line. */
function fullArgs(args) {
  const a = unwrap(args);
  if (typeof a === "string") return a.trim();
  if (!a || typeof a !== "object") return "";
  return Object.entries(a).map(([k, v]) => {
    const u = unwrap(v);
    return `${k}: ${typeof u === "string" ? u : JSON.stringify(u)}`;
  }).join("\n");
}

/** `full` only when the one-line `detail` lost something. */
function withFull(ev, text, n) {
  const t = String(text ?? "").trim();
  if (t && t !== ev.detail) ev.full = cap(t, n);
  return ev;
}

/** An event for a tool call: a spawn when the tool starts a subagent. */
export function toolEvent(ts, name, args) {
  const a = unwrap(args);
  const spawn = SPAWN_TOOLS.test(String(name));
  const ev = { ts, kind: spawn ? "spawn" : "tool", name: String(name), detail: describeTool(name, args) };
  if (spawn && a && typeof a === "object") {
    const model = unwrap(a.model ?? a.Model);
    if (model) ev.model = String(model);
  }
  return withFull(ev, fullArgs(args), FULL_ARGS);
}

export const sayEvent = (ts, text, kind = "say") =>
  withFull({ ts, kind, name: kind === "user" ? "user" : "agent", detail: squash(text, 400) }, text, FULL_TEXT);
