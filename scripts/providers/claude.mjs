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

/** {events: [ms], rows: [{key, ts, model, input, output, cache_write, cache_read}], lines, skipped} */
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
    rows.set(key, { key, ts, model: m.model || "?", input: num("input_tokens"), output: num("output_tokens"),
      cache_write: num("cache_creation_input_tokens"), cache_read: num("cache_read_input_tokens") });
  }
  return { events, rows: [...rows.values()], lines, skipped };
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
      else if (b?.type === "tool_use") out.push(toolEvent(ts, b.name, b.input));
    }
  }
  return out;
}
