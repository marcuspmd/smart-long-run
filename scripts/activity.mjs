#!/usr/bin/env node
/**
 * What the agents of a run are doing: the tool calls, messages and subagent spawns read from the
 * transcripts of the sessions attached to the run (the same files usage.mjs counts tokens from).
 *
 * Usage:
 *   node activity.mjs [dir] [--limit 40] [--json]
 *
 * Read-only. Each provider in providers/ exports activity(file) → [{ts, kind, name, detail}]:
 *   kind  user (a message from the user) · say (the agent's text) · think (its reasoning, when recorded) · tool (a tool call) · spawn (a subagent)
 * Node.js 18+, built-in modules only.
 */
import path from "node:path";
import { get as cfgGet, projectRoot } from "./config_get.mjs";
import { ensureCache, knownWindow, pastCompactions, readLive } from "./context-window.mjs";
import { isMain, parseArgs } from "./lib.mjs";
import { providerOf } from "./providers/index.mjs";
import { loadMeta } from "./session.mjs";
import { parseState } from "./state.mjs";
import { findStateDir } from "./statedir.mjs";
import { parseLocal } from "./usage.mjs";

export { describeTool, sayEvent, toolEvent } from "./providers/events.mjs";

const SID_RE = /^[A-Za-z0-9_\-]+$/;

/**
 * { agents: [{key, kind: 'main' | 'subagent', session, label, type, provider, events, last, count, state}] }
 * Events are newest last, limited to `limit` per agent, since the run started.
 * state: active (an event in the last 90 s) · done (a subagent that answered, or any agent once the run ended) · idle
 */
export function agentState(a, { now = Date.now(), runOver = false } = {}) {
  const last = a.events[a.events.length - 1];
  if (runOver && a.kind !== "main") return "done";
  if (a.kind !== "main" && last?.kind === "say" && (last.final || now - last.ts > 120_000)) return "done";
  if (a.last && now - a.last < 90_000) return "active";
  return runOver ? "done" : "idle";
}

/**
 * The context limit of an agent: the agent's own figure (Codex records it), else config `context_window` (an explicit choice wins)
 * — a number, or a map {<part of the model id> | <agent>: tokens, default: tokens} — else where this very
 * session compacted, else what the Claude Code status line recorded for the session or the model, or Codex for
 * the model (context-window.mjs), else null. source: agent | config | statusline | session
 */
export function contextWindow(root, model, own = null, { provider = "", session = "", peak = 0, compactions = [], cache = null, live = null } = {}) {
  if (own) return { tokens: own, source: "agent" };
  const k = knownWindow(cache, live, { session, model });
  const c = cfgGet("context_window", root, null);
  const num = (v) => (Number.isFinite(+v) && +v > 0 ? +v : null);
  if (num(c)) return { tokens: num(c), source: "config" };
  if (c && typeof c === "object") {
    const m = String(model || "").toLowerCase();
    const hit = Object.keys(c).filter((k) => k !== "default" && (m.includes(k.toLowerCase()) || k.toLowerCase() === provider)).sort((a, b) => b.length - a.length)[0];
    if (hit && num(c[hit])) return { tokens: num(c[hit]), source: "config" };
    if (num(c.default)) return { tokens: num(c.default), source: "config" };
  }
  if (k) return k;
  const own2 = Math.max(0, ...compactions.filter((x) => x.trigger === "auto").map((x) => x.pre || 0));
  if (own2 && own2 >= peak) return { tokens: own2, source: "session" };
  return null;
}

/** ≤ n points of a [[ts, v]] series, keeping the first, the last and each bucket's highest value. */
function thin(series, n = 80) {
  if (series.length <= n) return series;
  const out = [];
  const step = series.length / n;
  for (let i = 0; i < n; i++) {
    const part = series.slice(Math.floor(i * step), Math.floor((i + 1) * step));
    if (part.length) out.push(part.reduce((a, b) => (b[1] > a[1] ? b : a)));
  }
  if (out.at(-1) !== series.at(-1)) out[out.length - 1] = series.at(-1);
  return out;
}

/** Context and run time of one transcript: {context: {...} | null, runtime: {start, end, seconds, running}} */
export function agentDetails(provider, file, { root, state, now = Date.now(), cache = null, live = null, session = "" } = {}) {
  let ctx = null;
  try {
    ctx = typeof provider.context === "function" ? provider.context(file) : null;
  } catch {
    ctx = null;
  }
  let context = null;
  if (ctx) {
    const w = contextWindow(root, ctx.model, ctx.window, { provider: provider.name, session, peak: ctx.peak, compactions: ctx.compactions, cache, live });
    const compactAt = ctx.compactions.length ? Math.max(0, ...ctx.compactions.map((c) => c.pre || 0)) || null : null;
    context = {
      model: ctx.model, now: ctx.now, peak: ctx.peak, requests: ctx.requests,
      start: ctx.series?.[0]?.[1] || null, // the first request: what the agent carried before doing anything
      window: w?.tokens || null, window_source: w?.source || null,
      free: w ? Math.max(0, w.tokens - ctx.now) : null,
      pct: w ? Math.round((ctx.now / w.tokens) * 1000) / 10 : null,
      compactions: ctx.compactions, compacted_at: compactAt,
      past: w ? null : pastCompactions(cache, { provider: provider.name, model: ctx.model }),
      series: thin(ctx.series),
    };
  }
  const start = ctx?.first ?? null;
  const end = ctx?.last ?? null;
  const running = state !== "done";
  const runtime = start ? { start, end, running, seconds: Math.max(0, Math.round(((running ? now : end || now) - start) / 1000)) } : null;
  return { context, runtime };
}

/** The main session's context now (tokens of its last request), or null — the largest across attached sessions. */
export function mainContextNow(d) {
  let best = null;
  for (const s of loadMeta(d).sessions || []) {
    if (!SID_RE.test(String(s.id ?? ""))) continue;
    try {
      const provider = providerOf(s);
      if (typeof provider.context !== "function") continue;
      for (const f of provider.locate(s)) {
        if (f.kind !== "main") continue;
        const c = provider.context(f.file);
        if (c?.now && (!best || c.now > best.now)) best = { now: c.now, start: c.series?.[0]?.[1] || null, file: f.file };
      }
    } catch {
      /* no transcript: no number */
    }
  }
  return best;
}

/** The last `limit` events, plus the last `limit` things the agent said or thought: tool calls must not push them out. */
function recent(events, limit) {
  const keep = new Set(events.slice(-limit));
  for (const e of events.filter((x) => x.kind === "say" || x.kind === "think").slice(-limit)) keep.add(e);
  return events.filter((e) => keep.has(e));
}

export function collect(d, { limit = 60, now = Date.now(), cache = undefined, live = undefined } = {}) {
  if (cache === undefined) {
    try {
      cache = ensureCache();
    } catch {
      cache = null;
    }
  }
  if (live === undefined) live = readLive();
  let root = null;
  try {
    root = projectRoot(d);
  } catch {
    root = null;
  }
  const meta = loadMeta(d);
  const runOver = String(parseState(d).status || "").toUpperCase() !== "IN_PROGRESS";
  const started = parseLocal(parseState(d).started)?.getTime() || 0;
  const agents = [];
  const seen = new Set();
  for (const s of meta.sessions || []) {
    if (!SID_RE.test(String(s.id ?? ""))) continue;
    const provider = providerOf(s);
    if (typeof provider.activity !== "function") continue;
    let files = [];
    try {
      files = provider.locate(s);
    } catch {
      files = [];
    }
    for (const f of files) {
      if (seen.has(f.file)) continue;
      seen.add(f.file);
      let events = [];
      try {
        events = provider.activity(f.file).filter((e) => !started || e.ts >= started);
      } catch {
        events = [];
      }
      events.sort((x, y) => x.ts - y.ts);
      const id = f.info?.id || "";
      agents.push({
        key: `${s.id}:${id || "main"}`,
        kind: f.kind,
        session: s.id,
        id,
        label: f.kind === "main" ? `main · ${provider.name}` : f.info?.description || `subagent ${id.slice(0, 8)}`,
        type: f.info?.type || "",
        provider: provider.name,
        count: events.length,
        last: events.length ? events[events.length - 1].ts : null,
        events: recent(events, limit),
      });
      const ag = agents[agents.length - 1];
      ag.state = agentState({ kind: f.kind, events, last: ag.last }, { now, runOver });
      // a subagent shares its parent's Claude Code session: the window recorded for the session is the main one's
      Object.assign(ag, agentDetails(provider, f.file, { root, state: ag.state, now, cache, live, session: f.kind === "main" ? s.id : "" }));
    }
  }
  return { agents };
}

const fmtK = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(2).replace(/\.?0+$/, "")}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));
const fmtS = (s) => (s >= 3600 ? `${Math.floor(s / 3600)}h${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}` : s >= 60 ? `${Math.round(s / 60)}m` : `${s}s`);

/** "context 392k / 1M (39%) · free 608k · peak 392k · no compaction" */
export function contextLine(c) {
  const src = { session: " where this session compacted" }[c.window_source] || "";
  const used = c.window ? `context ${fmtK(c.now)} / ${fmtK(c.window)}${src ? ` (limit${src})` : ""} (${Math.round(c.pct)}%) · free ${fmtK(c.free)}`
    : `context ${fmtK(c.now)} (window unknown${c.past ? `; this model compacted before at ${fmtK(c.past.min)}–${fmtK(c.past.max)}` : ""})`;
  const comp = c.compactions.length
    ? `compacted ${c.compactions.length}× (${c.compactions.map((x) => (x.pre ? fmtK(x.pre) : "?")).join(", ")})`
    : "no compaction";
  return `${used} · peak ${fmtK(c.peak)} · ${comp}`;
}

function main(argv) {
  let a;
  let pos;
  try {
    ({ opts: a, positionals: pos } = parseArgs(argv, {
      "--limit": { name: "limit", type: "string" },
      "--json": { name: "json", type: "bool" },
    }));
  } catch (e) {
    console.error(`activity.mjs: ${e.message}`);
    return 2;
  }
  const d = findStateDir(pos[0] || process.cwd());
  if (!d) {
    console.log("no long-run state (.longrun/…/STATE.md) here or above");
    return 1;
  }
  const limit = Math.max(1, parseInt(a.limit || "40", 10) || 40);
  const r = collect(d, { limit });
  if (a.json) {
    console.log(JSON.stringify(r, null, 2));
    return 0;
  }
  if (!r.agents.length) console.log(`${path.basename(d)}: no transcript of an attached session found (session.mjs show)`);
  for (const ag of r.agents) {
    console.log(`\n${ag.kind === "main" ? "●" : "◆"} ${ag.label}${ag.type ? ` [${ag.type}]` : ""} — ${ag.state} · ${ag.count} event(s)` +
      (ag.runtime ? ` · ${ag.runtime.running ? "running for" : "ran"} ${fmtS(ag.runtime.seconds)}` : ""));
    if (ag.context) console.log(`  ${contextLine(ag.context)}`);
    for (const e of ag.events) {
      const t = new Date(e.ts).toTimeString().slice(0, 8);
      console.log(`  ${t}  ${e.kind.padEnd(5)} ${e.kind === "tool" || e.kind === "spawn" ? e.name + "  " : ""}${e.detail}`);
    }
  }
  return 0;
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
