/**
 * Codex (CLI, the ChatGPT desktop app, the IDE extension) rollouts:
 *   ($CODEX_HOME or ~/.codex)/sessions/YYYY/MM/DD/rollout-<local timestamp>-<thread id>.jsonl
 *   ($CODEX_HOME or ~/.codex)/archived_sessions/rollout-…-<thread id>.jsonl      archived threads
 * Idle rollouts may be compressed to `.jsonl.zst`; they are read when this Node has zstd
 * (22.15+), otherwise they are reported as skipped.
 * One record per line: {timestamp, type, payload}. Types used here:
 *   session_meta   payload.id (the thread id = CODEX_THREAD_ID = the hook's session_id) and
 *                  payload.source — a subagent has {subagent: {thread_spawn: {parent_thread_id, …}}}
 *   turn_context   payload.model, the model of the turns that follow
 *   event_msg      payload.type "token_count": payload.info.total_token_usage is CUMULATIVE for the
 *                  thread — {input_tokens, cached_input_tokens, output_tokens, reasoning_output_tokens,
 *                  total_tokens}; input INCLUDES cached, output INCLUDES reasoning. The event repeats
 *                  (e.g. on rate-limit updates) with the same totals, so each row is the delta from
 *                  the previous total; a total that goes down (a new process counting from zero) is
 *                  a fresh start.
 * Subagents (spawn_agent) are threads of their own with their own rollout.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { sayEvent, toolEvent } from "./events.mjs";

export const name = "codex";
export const label = "Codex rollouts";
const ID_RE = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl(?:\.zst)?$/i;
const PARENT_RE = /"parent_thread_id"\s*:\s*"([^"]+)"/;
const HEAD_BYTES = 512 * 1024; // session_meta is the first line; it carries the instructions, so it can be long

export const codexHome = () => process.env.CODEX_HOME || path.join(os.homedir(), ".codex");
const ls = (dir) => {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
};

/** Every rollout file under sessions/ and archived_sessions/. */
export function rollouts() {
  const out = [];
  const walk = (dir, depth) => {
    for (const e of ls(dir)) {
      const f = path.join(dir, e.name);
      if (e.isDirectory() && depth < 4) walk(f, depth + 1);
      else if (e.isFile() && e.name.startsWith("rollout-") && ID_RE.test(e.name)) out.push(f);
    }
  };
  walk(path.join(codexHome(), "sessions"), 0);
  walk(path.join(codexHome(), "archived_sessions"), 0);
  return out.sort();
}

export const threadIdOf = (file) => (path.basename(file).match(ID_RE) || [])[1] || null;

export function readRollout(file) {
  const buf = fs.readFileSync(file);
  if (!file.endsWith(".zst")) return buf.toString("utf8");
  if (typeof zlib.zstdDecompressSync !== "function") throw new Error("zstd needs Node.js 22.15+");
  return zlib.zstdDecompressSync(buf).toString("utf8");
}

/** The parent thread id of a subagent rollout, from its first line (null for a main thread). */
function parentOf(file) {
  let head;
  try {
    if (file.endsWith(".zst")) head = readRollout(file).slice(0, HEAD_BYTES);
    else {
      const fd = fs.openSync(file, "r");
      try {
        const b = Buffer.alloc(HEAD_BYTES);
        head = b.subarray(0, fs.readSync(fd, b, 0, HEAD_BYTES, 0)).toString("utf8");
      } finally {
        fs.closeSync(fd);
      }
    }
  } catch {
    return null;
  }
  const first = head.split("\n", 1)[0];
  try {
    const src = JSON.parse(first)?.payload?.source;
    return src?.subagent?.thread_spawn?.parent_thread_id || null;
  } catch {
    return (first.match(PARENT_RE) || [])[1] || null; // first line cut at HEAD_BYTES
  }
}

function mainFile(session, all) {
  if (session.transcript && threadIdOf(session.transcript) === session.id) {
    try {
      if (fs.statSync(session.transcript).isFile()) return session.transcript;
    } catch {
      /* moved (archived, compressed): look it up */
    }
  }
  const hits = all.filter((f) => threadIdOf(f) === session.id);
  return hits.find((f) => f.endsWith(".jsonl")) || hits[0] || null;
}

export function locate(session) {
  const all = rollouts();
  const f = mainFile(session, all);
  if (!f) return [];
  const files = [{ file: f, kind: "main", info: { session: session.id } }];
  let since = 0;
  try {
    since = fs.statSync(f).birthtimeMs || 0;
  } catch {
    /* no birth time: look at every rollout */
  }
  // children of each thread, among rollouts written after the parent started
  const byParent = new Map();
  for (const c of all) {
    if (c === f) continue;
    try {
      if (since && fs.statSync(c).mtimeMs < since - 60_000) continue;
    } catch {
      continue;
    }
    const parent = parentOf(c);
    if (!parent) continue;
    if (!byParent.has(parent)) byParent.set(parent, []);
    byParent.get(parent).push(c);
  }
  const seen = new Set([session.id]);
  const queue = [session.id];
  while (queue.length && files.length < 500) {
    for (const c of byParent.get(queue.shift()) || []) {
      const id = threadIdOf(c);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      files.push({ file: c, kind: "subagent", info: { session: session.id, id, description: "", type: "" } });
      queue.push(id); // a subagent may spawn its own
    }
  }
  return files;
}

export function recent(sinceMs) {
  const out = [];
  for (const f of rollouts()) {
    try {
      if (fs.statSync(f).mtimeMs < sinceMs) continue;
    } catch {
      continue;
    }
    const id = threadIdOf(f);
    if (id) out.push({ id, provider: name, transcript: f });
  }
  return out;
}

const USAGE_KEYS = ["input_tokens", "cached_input_tokens", "cache_write_input_tokens", "output_tokens"];

export function scan(file, since = null, until = null) {
  const events = [];
  const rows = [];
  let lines = 0;
  let skipped = 0;
  let text;
  try {
    text = readRollout(file);
  } catch {
    return { events, rows, lines, skipped: 1 };
  }
  let model = "?";
  let prev = null; // last cumulative total seen, whatever the window
  let n = 0;
  for (const line of text.split("\n")) {
    n++;
    if (!line.trim()) continue;
    lines++;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      skipped++;
      continue;
    }
    const p = o?.payload;
    if (!p || typeof p !== "object") continue;
    if (o.type === "turn_context" && p.model) model = String(p.model);
    const ts = Date.parse(o.timestamp);
    const inWindow = !Number.isNaN(ts) && !(since && ts < since) && !(until && ts > until);
    if (o.type === "response_item" || (o.type === "event_msg" && (p.type === "user_message" || p.type === "agent_message"))) {
      if (inWindow) events.push(ts);
      continue;
    }
    if (o.type !== "event_msg" || p.type !== "token_count") continue;
    const t = p.info?.total_token_usage;
    if (!t || typeof t !== "object") continue; // rate-limit-only update
    const cur = Object.fromEntries(USAGE_KEYS.map((k) => [k, parseInt(t[k] || 0, 10) || 0]));
    const reset = !prev || USAGE_KEYS.some((k) => cur[k] < prev[k]);
    const d = Object.fromEntries(USAGE_KEYS.map((k) => [k, reset ? cur[k] : cur[k] - prev[k]]));
    prev = cur;
    if (!inWindow) continue;
    events.push(ts);
    if (USAGE_KEYS.every((k) => d[k] === 0)) continue;
    const cached = Math.min(d.cached_input_tokens, d.input_tokens);
    const write = Math.min(d.cache_write_input_tokens, d.input_tokens - cached);
    rows.push({ key: `line:${n}`, ts, model, input: d.input_tokens - cached - write, output: d.output_tokens,
      cache_write: write, cache_read: cached });
  }
  return { events, rows, lines, skipped };
}

/** [{ts, kind, name, detail}] — user messages, the agent's text and its tool calls (activity.mjs). */
export function activity(file) {
  const out = [];
  let text;
  try {
    text = readRollout(file);
  } catch {
    return out;
  }
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    const p = o?.payload;
    const ts = Date.parse(o?.timestamp);
    if (!p || typeof p !== "object" || Number.isNaN(ts)) continue;
    if (o.type === "event_msg" && p.type === "user_message" && p.message) out.push(sayEvent(ts, p.message, "user"));
    else if (o.type === "event_msg" && p.type === "agent_message" && p.message) out.push(sayEvent(ts, p.message));
    else if (o.type === "response_item" && p.type === "reasoning") {
      const t = (Array.isArray(p.summary) ? p.summary : []).map((x) => x?.text || "").join("\n").trim();
      if (t) out.push(sayEvent(ts, t, "think"));
    }
    else if (o.type === "response_item" && (p.type === "function_call" || p.type === "custom_tool_call")) {
      out.push(toolEvent(ts, p.name || "tool", p.arguments ?? p.input));
    }
  }
  return out;
}

/** The whole text of the thread's last agent message (a subagent's answer), or null. */
export function finalText(file) {
  let text;
  try {
    text = readRollout(file);
  } catch {
    return null;
  }
  let last = null;
  for (const line of text.split("\n")) {
    if (!line.includes("agent_message")) continue;
    try {
      const o = JSON.parse(line);
      if (o?.type === "event_msg" && o.payload?.type === "agent_message" && o.payload.message) last = String(o.payload.message);
    } catch {
      /* skip */
    }
  }
  return last ? last.trim() : null;
}

/**
 * Context use (see claude.mjs context()): token_count events carry info.last_token_usage (the last request:
 * input_tokens includes cached) and info.model_context_window; a `compacted` record (or event_msg
 * context_compacted) marks a compaction. Best effort: older rollouts may lack these fields.
 */
export function context(file) {
  let text;
  try {
    text = readRollout(file);
  } catch {
    return null;
  }
  const series = [];
  const compactions = [];
  let window = null;
  let model = "";
  let first = null;
  let last = null;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    const ts = Date.parse(o.timestamp);
    if (Number.isNaN(ts)) continue;
    const p = o.payload || {};
    if (o.type === "turn_context" && p.model) model = String(p.model);
    if (o.type === "compacted" || (o.type === "event_msg" && p.type === "context_compacted")) {
      compactions.push({ ts, trigger: "auto", pre: series.at(-1)?.[1] || null, ms: null });
      continue;
    }
    if (o.type === "response_item" || o.type === "event_msg") {
      if (first === null) first = ts;
      last = ts;
    }
    if (o.type !== "event_msg" || p.type !== "token_count" || !p.info) continue;
    if (p.info.model_context_window) window = parseInt(p.info.model_context_window, 10) || window;
    const lu = p.info.last_token_usage;
    const tokens = lu ? parseInt(lu.input_tokens || 0, 10) || 0 : 0;
    if (tokens && series.at(-1)?.[1] !== tokens) series.push([ts, tokens]);
  }
  if (!series.length && !compactions.length) return null;
  return { model, now: series.at(-1)?.[1] || 0, peak: Math.max(0, ...series.map((s) => s[1])), requests: series.length,
    series, compactions, window, first, last };
}
