/**
 * Antigravity transcripts (CLI `agy`, the app and the IDE):
 *   ~/.gemini/<antigravity | antigravity-cli | antigravity-ide>/brain/<conversation id>/.system_generated/logs/transcript.jsonl
 * One step per line: {step_index, source, type, status, created_at, …}. Model calls are the
 * PLANNER_RESPONSE steps: model, input_tokens (uncached), cache_read_tokens, output_tokens — the
 * sums match the `usage` block of `agy -p --output-format json` for the conversation.
 * Older versions (and the IDE, as of late 2026) write the steps without token fields: those calls
 * are reported as untracked, never as zero.
 * A subagent is a conversation of its own, listed by the parent in
 *   <parent>/.system_generated/subagents/<child conversation id>.json   {conversationId, subagentDescriptor: {typeName, role}}
 * (`agy`'s own usage block leaves subagents out; this reader adds them.)
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isFile, readText } from "../lib.mjs";
import { sayEvent, toolEvent } from "./events.mjs";

export const name = "antigravity";
export const label = "Antigravity transcripts";
const PRODUCTS = ["antigravity", "antigravity-cli", "antigravity-ide"];
const LOGS = [".system_generated", "logs"];

const geminiDir = () => path.join(os.homedir(), ".gemini");
const ls = (dir) => {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
};

function transcriptOf(id, hint = null) {
  if (hint && isFile(hint)) return hint;
  for (const prod of PRODUCTS) {
    for (const n of ["transcript.jsonl", "transcript_full.jsonl"]) {
      const f = path.join(geminiDir(), prod, "brain", id, ...LOGS, n);
      if (isFile(f)) return f;
    }
  }
  return null;
}

/** [{id, description, type}] — the subagents the conversation behind `file` spawned. */
function children(file) {
  const dir = path.join(path.dirname(path.dirname(file)), "subagents");
  const out = [];
  for (const n of ls(dir).filter((x) => x.endsWith(".json")).sort()) {
    try {
      const o = JSON.parse(readText(path.join(dir, n)));
      const id = o.conversationId || n.replace(/\.json$/, "");
      out.push({ id, description: o.subagentDescriptor?.role || "", type: o.subagentDescriptor?.typeName || "" });
    } catch {
      /* half-written */
    }
  }
  return out;
}

export function locate(session) {
  const f = transcriptOf(session.id, session.transcript);
  if (!f) return [];
  const files = [{ file: f, kind: "main", info: { session: session.id } }];
  const seen = new Set([session.id]);
  const queue = [f];
  while (queue.length && files.length < 500) {
    for (const child of children(queue.shift())) {
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      const cf = transcriptOf(child.id);
      if (!cf) continue;
      files.push({ file: cf, kind: "subagent", info: { session: session.id, ...child } });
      queue.push(cf); // a subagent may spawn its own
    }
  }
  return files;
}

export function recent(sinceMs) {
  const out = [];
  for (const prod of PRODUCTS) {
    const brain = path.join(geminiDir(), prod, "brain");
    for (const id of ls(brain)) {
      const f = path.join(brain, id, ...LOGS, "transcript.jsonl");
      try {
        if (fs.statSync(f).mtimeMs >= sinceMs) out.push({ id, provider: name, transcript: f });
      } catch {
        /* no transcript */
      }
    }
  }
  return out;
}

export function scan(file, since = null, until = null) {
  const events = [];
  const rows = new Map();
  let lines = 0;
  let skipped = 0;
  let untracked = 0; // model calls the transcript holds no token counts for
  let text;
  try {
    text = readText(file);
  } catch {
    return { events, rows: [], lines, skipped, untracked };
  }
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
    const ts = Date.parse(o?.created_at);
    if (Number.isNaN(ts) || (since && ts < since) || (until && ts > until)) continue;
    events.push(ts);
    if (o.type !== "PLANNER_RESPONSE") continue;
    if (typeof o.input_tokens !== "number") {
      untracked++;
      continue;
    }
    const key = o.step_index ?? `line:${n}`;
    rows.set(key, { key, ts, model: o.model || "?", input: o.input_tokens || 0, output: o.output_tokens || 0,
      cache_write: 0, cache_read: o.cache_read_tokens || 0 });
  }
  return { events, rows: [...rows.values()], lines, skipped, untracked };
}

/** [{ts, kind, name, detail}] — user input, the agent's text and its tool calls (activity.mjs). */
export function activity(file) {
  const out = [];
  let text;
  try {
    text = readText(file);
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
    const ts = Date.parse(o?.created_at);
    if (Number.isNaN(ts)) continue;
    if (o.type === "USER_INPUT" && typeof o.content === "string") {
      const m = o.content.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/);
      out.push(sayEvent(ts, m ? m[1] : o.content, "user"));
    } else if (o.type === "PLANNER_RESPONSE") {
      if (typeof o.thinking === "string" && o.thinking.trim()) out.push(sayEvent(ts, o.thinking, "think"));
      if (typeof o.content === "string" && o.content.trim()) out.push(sayEvent(ts, o.content));
      for (const t of o.tool_calls || []) if (t?.name) out.push(toolEvent(ts, t.name, t.args));
    }
  }
  return out;
}

/**
 * Context use (see claude.mjs context()). The context of a model call is input_tokens + cache_read_tokens of
 * its PLANNER_RESPONSE step. A CHECKPOINT step ("Resuming from a compaction") is a compaction: `pre` is the
 * context of the call before it. The model and the window are not in the transcript.
 */
export function context(file) {
  let text;
  try {
    text = readText(file);
  } catch {
    return null;
  }
  const series = [];
  const compactions = [];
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
    const ts = Date.parse(o?.created_at);
    if (Number.isNaN(ts)) continue;
    if (first === null) first = ts;
    last = ts;
    if (o.type === "CHECKPOINT") {
      compactions.push({ ts, trigger: "auto", pre: series.at(-1)?.[1] || null, ms: null });
      continue;
    }
    if (o.type !== "PLANNER_RESPONSE" || typeof o.input_tokens !== "number") continue;
    series.push([ts, (o.input_tokens || 0) + (o.cache_read_tokens || 0)]);
  }
  if (!series.length && !compactions.length) return null;
  return { model: "", now: series.at(-1)?.[1] || 0, peak: Math.max(0, ...series.map((x) => x[1])), requests: series.length,
    series, compactions, first, last };
}
