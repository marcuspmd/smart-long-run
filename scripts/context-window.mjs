#!/usr/bin/env node
/**
 * Where each agent's context runs out, learned from this machine's own history — the dashboard's
 * "context used / free" when the config sets no context_window.
 *
 * Usage:
 *   node context-window.mjs            learn (cached in ~/.ai/context-windows.json) and print what was found
 *   node context-window.mjs --json
 *
 * What each agent leaves behind:
 *   Claude Code   the window itself only reaches the status line (context_window.context_window_size):
 *                 statusline.mjs records it per session and per model (install-statusline.sh). The
 *                 transcripts only hold where auto-compactions happened (compact_boundary preTokens) — that
 *                 varies with each session's window (one model: ~200k in some sessions, ~1M in others), so
 *                 those points are a hint, never a window.
 *   Antigravity   CHECKPOINT steps ("Resuming from a compaction"): the context of the call before each one.
 *   Codex         token_count events carry model_context_window: the window itself, per model.
 *   Gemini CLI    nothing reliable (compactions are only inferred) — set context_window in the config.
 * Only the newest transcripts are read (--max-files, default 400 per agent). Node.js 18+, built-in modules.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isMain, parseArgs, readText } from "./lib.mjs";
import * as antigravity from "./providers/antigravity.mjs";
import * as claude from "./providers/claude.mjs";
import * as codex from "./providers/codex.mjs";

export const cacheFile = () => path.join(os.homedir(), ".ai", "context-windows.json");
export const liveFile = () => path.join(os.homedir(), ".ai", "context-windows-live.json");

/** What the status line saw: {sessions: {<id>: {window, model, at}}, models: {<model id>: window}}. */
export function readLive() {
  try {
    return JSON.parse(readText(liveFile()));
  } catch {
    return { sessions: {}, models: {} };
  }
}

/** Record a Claude Code status line payload (statusline.mjs). Keeps the newest 300 sessions. */
export function recordLive(payload) {
  const w = parseInt(payload?.context_window?.context_window_size || 0, 10) || 0;
  const id = String(payload?.session_id || "");
  if (!w || !id) return false;
  const model = String(payload?.model?.id || "");
  const live = readLive();
  const prev = live.sessions[id];
  if (prev && prev.window === w && prev.model === model && Date.now() - Date.parse(prev.at) < 600_000) return false;
  live.sessions[id] = { window: w, model, at: new Date().toISOString() };
  if (model) live.models[model] = w;
  const keep = Object.entries(live.sessions).sort((a, b) => Date.parse(b[1].at) - Date.parse(a[1].at)).slice(0, 300);
  live.sessions = Object.fromEntries(keep);
  fs.mkdirSync(path.dirname(liveFile()), { recursive: true });
  const tmp = `${liveFile()}.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(live) + "\n");
  fs.renameSync(tmp, liveFile());
  return true;
}
const ls = (dir) => {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
};
const newest = (files, n) => files.map((f) => {
  try {
    return [f, fs.statSync(f).mtimeMs];
  } catch {
    return [f, 0];
  }
}).sort((a, b) => b[1] - a[1]).slice(0, n).map((x) => x[0]);
const round = (n) => Math.round(n / 1000) * 1000;

function learnClaude(max) {
  const base = claude.projectsBase();
  const files = newest(ls(base).flatMap((p) => ls(path.join(base, p)).filter((n) => n.endsWith(".jsonl")).map((n) => path.join(base, p, n))), max);
  const out = {};
  for (const f of files) {
    let text;
    try {
      text = readText(f);
    } catch {
      continue;
    }
    if (!text.includes("compact_boundary")) continue;
    let model = "";
    for (const l of text.split("\n")) {
      if (!l.includes('"assistant"') && !l.includes("compact_boundary")) continue;
      let o;
      try {
        o = JSON.parse(l);
      } catch {
        continue;
      }
      if (o.type === "assistant" && o.message?.model && o.message.model !== "<synthetic>") model = o.message.model;
      const m = o.subtype === "compact_boundary" ? o.compactMetadata : null;
      if (m && m.trigger !== "manual" && m.preTokens && model) (out[model] ||= []).push(round(m.preTokens));
    }
  }
  return out;
}

function learnAntigravity(max) {
  const g = path.join(os.homedir(), ".gemini");
  const files = [];
  for (const prod of ["antigravity", "antigravity-cli", "antigravity-ide"]) {
    for (const id of ls(path.join(g, prod, "brain"))) {
      const dir = path.join(g, prod, "brain", id, ".system_generated", "logs");
      const n = ["transcript.jsonl", "transcript_full.jsonl"].find((x) => fs.existsSync(path.join(dir, x)));
      if (n) files.push(path.join(dir, n));
    }
  }
  const pts = [];
  for (const f of newest(files, max)) {
    let text;
    try {
      text = readText(f);
    } catch {
      continue;
    }
    if (!text.includes('"CHECKPOINT"')) continue;
    const c = antigravity.context(f);
    for (const k of c?.compactions || []) if (k.pre) pts.push(round(k.pre));
  }
  return pts.length ? { antigravity: pts } : {};
}

function learnCodex(max) {
  const out = {};
  let files = [];
  try {
    files = newest(codex.rollouts().filter((f) => f.endsWith(".jsonl")), max);
  } catch {
    files = [];
  }
  for (const f of files) {
    let text;
    try {
      text = codex.readRollout(f);
    } catch {
      continue;
    }
    if (!text.includes("model_context_window")) continue;
    const c = codex.context(f);
    if (c?.window) out[c.model || "codex"] = c.window;
  }
  return out;
}

/** {at, compactions: {<model or agent>: [tokens…]}, windows: {<model>: tokens}} — and writes the cache. */
export function learn({ maxFiles = 400, write = true } = {}) {
  const r = { at: new Date().toISOString(), compactions: { ...learnClaude(maxFiles), ...learnAntigravity(maxFiles) }, windows: learnCodex(maxFiles) };
  for (const k of Object.keys(r.compactions)) r.compactions[k] = [...new Set(r.compactions[k])].sort((a, b) => a - b);
  if (write) {
    try {
      fs.mkdirSync(path.dirname(cacheFile()), { recursive: true });
      fs.writeFileSync(cacheFile(), JSON.stringify(r, null, 2) + "\n");
    } catch {
      /* read-only home: the result is still returned */
    }
  }
  return r;
}

export function readCache() {
  try {
    return JSON.parse(readText(cacheFile()));
  } catch {
    return null;
  }
}

/** The cache, re-learned when missing or older than `maxAgeDays`. */
export function ensureCache({ maxAgeDays = 7 } = {}) {
  const c = readCache();
  if (c && Date.now() - Date.parse(c.at) < maxAgeDays * 86_400_000) return c;
  try {
    return learn();
  } catch {
    return c;
  }
}

/**
 * A known window: the one the status line recorded for this session, else for this model (a subagent runs
 * in the same Claude Code), else the one Codex recorded for the model. {tokens, source} | null
 */
export function knownWindow(cache, live, { session = "", model = "" } = {}) {
  const s = live?.sessions?.[session];
  if (s?.window) return { tokens: s.window, source: "statusline" };
  const m = String(model || "").toLowerCase();
  const lm = Object.entries(live?.models || {}).find(([k]) => k.toLowerCase() === m);
  if (lm) return { tokens: lm[1], source: "statusline" };
  const win = Object.entries(cache?.windows || {}).find(([k]) => k.toLowerCase() === m);
  return win ? { tokens: win[1], source: "agent" } : null;
}

/** Where this model (or agent) auto-compacted before on this machine: {min, max, n} | null — a hint only. */
export function pastCompactions(cache, { provider = "", model = "" } = {}) {
  const m = String(model || "").toLowerCase();
  const key = m ? Object.keys(cache?.compactions || {}).find((k) => k.toLowerCase() === m) : provider === "antigravity" ? "antigravity" : null;
  const pts = key ? cache.compactions[key] : null;
  return pts?.length ? { min: pts[0], max: pts.at(-1), n: pts.length } : null;
}

function main(argv) {
  let a;
  try {
    ({ opts: a } = parseArgs(argv, { "--json": { name: "json", type: "bool" }, "--max-files": { name: "max", type: "string" } }));
  } catch (e) {
    console.error(`context-window.mjs: ${e.message}`);
    return 2;
  }
  const r = learn({ maxFiles: Math.max(1, parseInt(a.max || "400", 10) || 400) });
  if (a.json) {
    console.log(JSON.stringify(r, null, 2));
    return 0;
  }
  const k = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(2).replace(/\.?0+$/, "")}M` : `${Math.round(n / 1000)}k`);
  const lines = [];
  for (const [m, w] of Object.entries(r.windows)) lines.push(`  ${m}: window ${k(w)} (recorded by Codex)`);
  for (const [m, w] of Object.entries(readLive().models || {})) lines.push(`  ${m}: window ${k(w)} (Claude Code status line)`);
  for (const [m, v] of Object.entries(r.compactions)) lines.push(`  ${m}: auto-compacted before at ${v.length > 6 ? `${k(v[0])} … ${k(v.at(-1))} (${v.length} points)` : v.map(k).join(", ")} — a hint, not the window`);
  console.log(lines.length ? `[context-window] found on this machine (${cacheFile()}):\n${lines.join("\n")}` :
    "[context-window] nothing found in the transcripts yet");
  if (!Object.keys(readLive().models || {}).length) console.log("[context-window] Claude Code: its window reaches only the status line — `bash install-statusline.sh` records it; or set context_window in .ai/long-run.yml");
  return 0;
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
