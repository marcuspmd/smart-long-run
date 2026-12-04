/**
 * Claude Code transcripts: ($CLAUDE_CONFIG_DIR or ~/.claude)/projects/<slug>/<session>.jsonl and
 * <session>/subagents/agent-*.jsonl (+ .meta.json), where <slug> is the project path with every
 * non-alphanumeric character replaced by "-".
 * Tokens: input_tokens (uncached) · output_tokens · cache_creation_input_tokens · cache_read_input_tokens.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isFile, readText } from "../lib.mjs";
import { sayEvent, toolEvent } from "./events.mjs";

export const name = "claude";
export const label = "Claude Code transcripts";
const EVENT_RE = /"type"\s*:\s*"(?:user|assistant)"/;

export const projectsBase = () => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), "projects");
const ls = (dir) => {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
};

function mainFile(session) {
  const hints = [session.transcript, session.dir ? path.join(session.dir, `${session.id}.jsonl`) : null];
  const hit = hints.find((h) => h && isFile(h));
  if (hit) return hit;
  const base = projectsBase();
  return ls(base).map((p) => path.join(base, p, `${session.id}.jsonl`)).find(isFile) || null;
}

/** [{file, kind: 'main' | 'subagent', info}] */
export function locate(session) {
  const f = mainFile(session);
  if (!f) return [];
  const stem = path.basename(f, ".jsonl");
  const files = [{ file: f, kind: "main", info: { session: stem } }];
  const subDir = path.join(path.dirname(f), stem, "subagents");
  for (const n of ls(subDir).filter((x) => x.startsWith("agent-") && x.endsWith(".jsonl")).sort()) {
    const sub = path.join(subDir, n);
    const info = { session: stem, id: path.basename(n, ".jsonl").replace(/^agent-/, "") };
    try {
      const m = JSON.parse(readText(sub.replace(/\.jsonl$/, ".meta.json")));
      info.description = m.description || "";
      info.type = m.agentType || "";
    } catch {
      /* no meta */
    }
    files.push({ file: sub, kind: "subagent", info });
  }
  return files;
}

/** Main transcripts touched since `sinceMs` — candidates when resolving an attach claim. */
export function recent(sinceMs) {
  const base = projectsBase();
  const out = [];
  for (const p of ls(base)) {
    for (const n of ls(path.join(base, p))) {
      if (!n.endsWith(".jsonl")) continue;
      const f = path.join(base, p, n);
      try {
        if (fs.statSync(f).mtimeMs >= sinceMs) out.push({ id: path.basename(n, ".jsonl"), provider: name, transcript: f });
      } catch {
        /* gone */
      }
    }
  }
  return out;
}

/**
 * {events: [ms], rows: [{key, ts, model, input, output, cache_write, cache_read, cache_write_1h, ttl, effort, speed,
 * thinking}], lines, skipped}. ttl: "1h" | "5m" | null (no cache write, or an older transcript).
 */
export function scan(file, since = null, until = null) {
  const events = [];
  const rows = new Map();
  let lines = 0;
  let skipped = 0;
  let text;
  try {
    text = readText(file);
  } catch {
    return { events, rows: [], lines, skipped };
  }
  let n = 0;
  for (const line of text.split("\n")) {
    n++;
    if (!line.trim()) continue;
    lines++;
    if (!EVENT_RE.test(line)) continue; // bookkeeping entries (titles, snapshots, attachments)
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      skipped++;
      continue;
    }
    if (o.type !== "user" && o.type !== "assistant") continue;
    const ts = Date.parse(o.timestamp);
    if (Number.isNaN(ts) || (since && ts < since) || (until && ts > until)) continue;
    events.push(ts);
    const m = o.message;
    if (o.type !== "assistant" || !m || typeof m !== "object" || !m.usage || typeof m.usage !== "object") continue;
    const u = m.usage;
    const num = (k) => parseInt(u[k] || 0, 10) || 0;
    // one message is written once per content block with the same usage: keep it once.
    // Without an id the line number is the key — never a shared null that merges every message.
    const key = m.id || o.requestId || o.uuid || `line:${n}`;
    const cc = u.cache_creation && typeof u.cache_creation === "object" ? u.cache_creation : null;
    const w1h = cc ? parseInt(cc.ephemeral_1h_input_tokens || 0, 10) || 0 : 0;
    const w5m = cc ? parseInt(cc.ephemeral_5m_input_tokens || 0, 10) || 0 : 0;
    // how the request was made: a change between two requests rebuilds the prompt cache (cachewatch.mjs)
    rows.set(key, { key, ts, model: m.model || "?", input: num("input_tokens"), output: num("output_tokens"),
      cache_write: num("cache_creation_input_tokens"), cache_read: num("cache_read_input_tokens"),
      cache_write_1h: w1h, ttl: w1h ? "1h" : w5m ? "5m" : null,
      effort: typeof o.effort === "string" ? o.effort : null, speed: typeof u.speed === "string" ? u.speed : null,
      thinking: parseInt(u.output_tokens_details?.thinking_tokens || 0, 10) || 0 });
  }
  return { events, rows: [...rows.values()], lines, skipped };
}

/**
 * The whole text of the last assistant message in a transcript — for a subagent, its answer to the main session
 * (verification.mjs records a verifier's round from it, verbatim). null when there is none.
 */
export function finalText(file) {
  let text;
  try {
    text = readText(file);
  } catch {
    return null;
  }
  let lastId = null;
  const parts = new Map();
  for (const line of text.split("\n")) {
    if (!line.includes('"assistant"')) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (o.type !== "assistant" || !Array.isArray(o.message?.content)) continue;
    const texts = o.message.content.filter((b) => b?.type === "text" && b.text?.trim()).map((b) => b.text);
    if (!texts.length) continue;
    const id = o.message.id || o.uuid || String(parts.size);
    if (!parts.has(id)) parts.set(id, []);
    parts.get(id).push(...texts);
    lastId = id;
  }
  return lastId ? parts.get(lastId).join("\n\n").trim() : null;
}

/** [{ts, kind, name, detail}] — the user's messages, the agent's text and its tool calls (activity.mjs). */
export function activity(file) {
  const out = [];
  let text;
  try {
    text = readText(file);
  } catch {
    return out;
  }
  const seen = new Set();
  for (const line of text.split("\n")) {
    if (!EVENT_RE.test(line)) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    const ts = Date.parse(o.timestamp);
    if (Number.isNaN(ts) || !o.message) continue;
    const content = o.message.content;
    if (o.type === "user") {
      if (o.isMeta) continue;
      if (typeof content === "string" && content.trim() && !content.startsWith("<")) out.push(sayEvent(ts, content, "user"));
      else if (Array.isArray(content)) {
        for (const b of content) if (b?.type === "text" && b.text?.trim() && !b.text.startsWith("<")) out.push(sayEvent(ts, b.text, "user"));
      }
      continue;
    }
    if (!Array.isArray(content)) continue;
    for (const b of content) {
      const k = b?.id || null;
      if (k && seen.has(k)) continue;
      if (k) seen.add(k);
      if (b?.type === "text" && b.text?.trim()) {
        const e = sayEvent(ts, b.text);
        if (o.message.stop_reason === "end_turn") e.final = true; // the turn ended on this text: a subagent has answered
        out.push(e);
      }
      else if (b?.type === "thinking" && b.thinking?.trim()) out.push(sayEvent(ts, b.thinking, "think"));
      else if (b?.type === "tool_use") out.push(toolEvent(ts, b.name, b.input));
    }
  }
  return out;
}

/**
 * How the context window is being used: {model, now, peak, requests, series: [[ts, tokens]], compactions:
 * [{ts, trigger, pre, ms}], first, last}. The context of a request is everything the model read for it:
 * input + cache read + cache write. A compaction is a `system` line with subtype compact_boundary
 * (compactMetadata.preTokens = the context it replaced). The window size is not in the transcript.
 */
export function context(file) {
  let text;
  try {
    text = readText(file);
  } catch {
    return null;
  }
  const byId = new Map();
  const compactions = [];
  let first = null;
  let last = null;
  for (const line of text.split("\n")) {
    if (!line.includes('"timestamp"')) continue;
    const isMsg = EVENT_RE.test(line);
    const isCompact = line.includes("compact_boundary");
    if (!isMsg && !isCompact) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    const ts = Date.parse(o.timestamp);
    if (Number.isNaN(ts)) continue;
    if (o.type === "system" && o.subtype === "compact_boundary") {
      const m = o.compactMetadata || {};
      compactions.push({ ts, trigger: m.trigger || "auto", pre: parseInt(m.preTokens || 0, 10) || null, ms: m.durationMs || null });
      continue;
    }
    if (o.type !== "user" && o.type !== "assistant") continue;
    if (first === null) first = ts;
    last = ts;
    const u = o.type === "assistant" && o.message?.usage;
    if (!u || typeof u !== "object") continue;
    const n = (k) => parseInt(u[k] || 0, 10) || 0;
    const tokens = n("input_tokens") + n("cache_read_input_tokens") + n("cache_creation_input_tokens");
    const key = o.message.id || o.requestId || o.uuid || `${ts}`;
    byId.set(key, { ts, tokens, model: o.message.model || "" });
  }
  const reqs = [...byId.values()].filter((r) => r.tokens > 0).sort((a, b) => a.ts - b.ts);
  if (!reqs.length && !compactions.length) return null;
  return {
    model: reqs.at(-1)?.model || "",
    now: reqs.at(-1)?.tokens || 0,
    peak: Math.max(0, ...reqs.map((r) => r.tokens)),
    requests: reqs.length,
    series: reqs.map((r) => [r.ts, r.tokens]),
    compactions,
    first,
    last,
  };
}
