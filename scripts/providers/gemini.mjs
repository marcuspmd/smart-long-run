/**
 * Gemini CLI session recordings: ($GEMINI_CLI_HOME or ~)/.gemini/tmp/<project>/chats/
 *   session-<timestamp>-<first 8 chars of the session id>.jsonl   current format, one record per line
 *   session-….json                                               legacy format, one ConversationRecord
 *   <parent session id>/<subagent session id>.jsonl               subagents
 * JSONL records: a metadata header ({sessionId, kind, …}), messages ({id, timestamp, type, …};
 * a later line with the same id replaces the earlier one), and $set / $patch / $rewindTo lines.
 * Tokens (gemini messages): input = promptTokenCount, which INCLUDES `cached`; output excludes
 * `thoughts`; `tool` is the tool-use prompt; total = input + output + thoughts + tool.
 * Rewound messages still count: those tokens were spent.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isDir, isFile, readText } from "../lib.mjs";
import { sayEvent, toolEvent } from "./events.mjs";

export const name = "gemini";
export const label = "Gemini CLI session files";

export const geminiHome = () => path.join(process.env.GEMINI_CLI_HOME || os.homedir(), ".gemini");
const ls = (dir) => {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
};
const isSessionFile = (n) => n.startsWith("session-") && (n.endsWith(".jsonl") || n.endsWith(".json"));

/** {header, messages: Map(id → record), lines, skipped} for either format. */
export function load(file) {
  const out = { header: {}, messages: new Map(), lines: 0, skipped: 0 };
  let text;
  try {
    text = readText(file);
  } catch {
    return out;
  }
  if (file.endsWith(".json")) { // legacy: one object
    try {
      const o = JSON.parse(text);
      out.header = { sessionId: o.sessionId, kind: o.kind, summary: o.summary };
      for (const m of o.messages || []) {
        out.lines++;
        if (m && typeof m.id === "string") out.messages.set(m.id, m);
      }
    } catch {
      out.skipped++;
    }
    return out;
  }
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    out.lines++;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      out.skipped++;
      continue;
    }
    if (!o || typeof o !== "object") continue;
    if (o.$set && typeof o.$set === "object") Object.assign(out.header, o.$set);
    else if ("$patch" in o || "$rewindTo" in o) continue;
    else if (typeof o.id === "string") out.messages.set(o.id, o); // last line with an id wins
    else if (o.sessionId) Object.assign(out.header, o);
  }
  return out;
}

const sessionIdOf = (file) => load(file).header.sessionId || null;

function mainFiles(session) {
  const hits = new Set();
  if (session.transcript && isFile(session.transcript)) hits.add(session.transcript);
  const short = String(session.id).slice(0, 8);
  const tmp = path.join(geminiHome(), "tmp");
  // a resumed session keeps its id and may get another file: take every file of this session
  const dirs = session.transcript ? [path.dirname(session.transcript)] : ls(tmp).map((p) => path.join(tmp, p, "chats"));
  for (const dir of dirs) {
    for (const n of ls(dir)) {
      if (!isSessionFile(n) || !n.includes(`-${short}.`)) continue;
      const f = path.join(dir, n);
      if (!hits.has(f) && sessionIdOf(f) === session.id) hits.add(f);
    }
  }
  return [...hits].sort();
}

export function locate(session) {
  const files = [];
  for (const f of mainFiles(session)) {
    files.push({ file: f, kind: "main", info: { session: session.id } });
    const subDir = path.join(path.dirname(f), session.id);
    if (!isDir(subDir)) continue;
    for (const n of ls(subDir).filter((x) => x.endsWith(".jsonl") || x.endsWith(".json")).sort()) {
      const sub = path.join(subDir, n);
      if (files.some((x) => x.file === sub)) continue;
      files.push({ file: sub, kind: "subagent", info: { session: session.id, id: n.replace(/\.jsonl?$/, ""),
        description: String(load(sub).header.summary || ""), type: "" } });
    }
  }
  return files;
}

export function recent(sinceMs) {
  const tmp = path.join(geminiHome(), "tmp");
  const out = [];
  for (const p of ls(tmp)) {
    const dir = path.join(tmp, p, "chats");
    for (const n of ls(dir)) {
      if (!isSessionFile(n)) continue;
      const f = path.join(dir, n);
      try {
        if (fs.statSync(f).mtimeMs < sinceMs) continue;
      } catch {
        continue;
      }
      const id = sessionIdOf(f);
      if (id) out.push({ id, provider: name, transcript: f });
    }
  }
  return out;
}

export function scan(file, since = null, until = null) {
  const { messages, lines, skipped } = load(file);
  const events = [];
  const rows = [];
  let untracked = 0; // model messages recorded without a token summary
  for (const m of messages.values()) {
    const ts = Date.parse(m.timestamp);
    if (Number.isNaN(ts) || (since && ts < since) || (until && ts > until)) continue;
    if (m.type === "user" || m.type === "gemini") events.push(ts);
    const t = m.tokens;
    if (m.type !== "gemini") continue;
    if (!t || typeof t !== "object") {
      untracked++;
      continue;
    }
    const num = (k) => parseInt(t[k] || 0, 10) || 0;
    const cached = Math.min(num("cached"), num("input"));
    rows.push({ key: m.id, ts, model: m.model || "?", input: num("input") - cached + num("tool"),
      output: num("output") + num("thoughts"), cache_write: 0, cache_read: cached });
  }
  return { events, rows, lines, skipped, untracked };
}

/** [{ts, kind, name, detail}] — user messages, the agent's text and its tool calls (activity.mjs). */
export function activity(file) {
  const out = [];
  const textOf = (c) => (typeof c === "string" ? c : Array.isArray(c) ? c.map((p) => p?.text || "").join(" ") : "");
  for (const m of load(file).messages.values()) {
    const ts = Date.parse(m.timestamp);
    if (Number.isNaN(ts)) continue;
    const t = textOf(m.content);
    if (m.type === "user" && t.trim()) out.push(sayEvent(ts, t, "user"));
    if (m.type !== "gemini") continue;
    for (const th of m.thoughts || []) {
      const text = [th?.subject, th?.description].filter(Boolean).join(" — ");
      if (text) out.push(sayEvent(Date.parse(th.timestamp) || ts, text, "think"));
    }
    if (t.trim()) out.push(sayEvent(ts, t));
    for (const c of m.toolCalls || []) if (c?.name) out.push(toolEvent(Date.parse(c.timestamp) || ts, c.name, c.args));
  }
  return out;
}

/**
 * Context use (see claude.mjs context()): the context of a model message is tokens.input (prompt, cached
 * included). The recording has no compaction record, so a drop of more than half from a context above 30k
 * is reported as a compaction with trigger "inferred".
 */
export function context(file) {
  const { messages } = load(file);
  const series = [];
  const compactions = [];
  let model = "";
  let first = null;
  let last = null;
  const ms = [...messages.values()].map((m) => ({ m, ts: Date.parse(m.timestamp) })).filter((x) => !Number.isNaN(x.ts)).sort((a, b) => a.ts - b.ts);
  for (const { m, ts } of ms) {
    if (first === null) first = ts;
    last = ts;
    if (m.type !== "gemini" || !m.tokens) continue;
    if (m.model) model = m.model;
    const v = parseInt(m.tokens.input || 0, 10) || 0;
    if (!v) continue;
    const prev = series.at(-1)?.[1];
    if (prev && prev > 30_000 && v < prev / 2) compactions.push({ ts, trigger: "inferred", pre: prev, ms: null });
    series.push([ts, v]);
  }
  if (!series.length) return null;
  return { model, now: series.at(-1)[1], peak: Math.max(...series.map((x) => x[1])), requests: series.length, series, compactions, first, last };
}
