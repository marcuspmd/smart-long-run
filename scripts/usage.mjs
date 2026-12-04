#!/usr/bin/env node
/**
 * Time and token usage of a smart-long-run task, and its budget.
 *
 * Usage:
 *   node usage.mjs [dir]               human-readable summary
 *   node usage.mjs [dir] --check       one-line budget status (run it after every step); also
 *                                      attaches the current agent session to the run
 *   node usage.mjs [dir] --markdown    "## Usage" block for REPORT.md
 *   node usage.mjs [dir] --oneline     "2h10 · 1.9M tok", for the memory Run History
 *   node usage.mjs [dir] --json        JSON (read-only)
 *   node usage.mjs [dir] --doctor      where the numbers come from: sessions, files, lines read / unparsable
 *   --session [<provider>:]<id>        attach this session explicitly (provider: claude | gemini | antigravity | codex)
 *
 * Every mode except --json and --doctor is a checkpoint: it snapshots the phase (per-phase table),
 * marks the end of a finished run, and appends phase changes and the first WARN / EXCEEDED to LOG.md.
 *
 * Source: the transcripts of the sessions attached to the run (<state dir>/usage.json, see
 * session.mjs) — Claude Code, Gemini CLI, Antigravity and Codex each have a reader in providers/.
 * Sessions that are not attached are never counted. Only entries since STATE.md `started` count.
 *
 * Token metric (budget), the same in every agent: uncached input + output (thinking included)
 * + cache writes where the agent reports them. Cache reads are reported apart and not counted —
 * in a long session they dominate and mostly re-read the same context.
 * Active time: sum of the gaps between transcript events, dropping gaps longer than 15 min
 * (waiting at the gate, the night between two sessions). No attached session or no transcript
 * (Claude app, other agents): wall clock since `started`, tokens n/a.
 *
 * Budget: STATE.md `budget_time` / `budget_tokens` (set at the gate; "none" = no limit), else
 * config limits.max_duration / limits.max_tokens, else the built-in default (4h / 10M tokens).
 * Counted from `budget_since` (a resumed PAUSED run) or `started`.
 * Status: NONE | OK | WARN (>= limits.budget_warn_at, 0.8) | EXCEEDED.
 * Node.js 18+, built-in modules only.
 */
import fs from "node:fs";
import path from "node:path";
import { get as cfgGet, projectRoot, resolvePath } from "./config_get.mjs";
import { missingHooks, resolveEnvironment } from "./env.mjs";
import { SCRIPTS_DIR, fmtLocal, isFile, isMain, isoLocal, readText } from "./lib.mjs";
import { PROVIDERS, providerOf } from "./providers/index.mjs";
import { ENV_PROVIDER, PROVIDER_NAMES, addSession, attach, bindFromTranscript, currentSession, hasSession, loadMeta, saveMeta } from "./session.mjs";
import { findStateDir } from "./statedir.mjs";
import { AVOIDABLE, cacheEvents, summarize, weightsFor } from "./cachewatch.mjs";

export { loadMeta };

const IDLE_GAP_S = 15 * 60;
/** Budget of a run when neither STATE.md nor the config sets one. */
export const DEFAULT_BUDGET = { time: "4h", tokens: "10M" };
const KV_RE = /^\s*([a-z_]+)\s*:\s*([^#\n]*?)\s*(?:#.*)?$/i;
const NONE_WORDS = new Set(["", "0", "none", "no", "off", "false", "-", "nenhum", "sem"]);
const SID_RE = /^[A-Za-z0-9_\-]+$/;

// ---------- small parsers / formatters ----------

/** '90m' / '3h' / '1h30m' / '45' (a bare number is minutes) → seconds, or null for no limit. */
export function parseDuration(v) {
  if (v === null || v === undefined) return null;
  const s = String(v).trim().toLowerCase();
  if (NONE_WORDS.has(s)) return null;
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s) * 60;
  let total = 0;
  let matched = false;
  for (const m of s.matchAll(/(\d+(?:\.\d+)?)\s*(h|hr|hrs|hours?|m|min|mins|minutes?|s|sec|secs|seconds?)/g)) {
    matched = true;
    total += Number(m[1]) * { h: 3600, m: 60, s: 1 }[m[2][0]];
  }
  return matched && total > 0 ? total : null;
}

/** '5M' / '500k' / '1.5m' / '2_000_000' / 2000000 → integer or null. */
export function parseTokens(v) {
  if (v === null || v === undefined) return null;
  const s = String(v).trim().toLowerCase().replace(/[_,]/g, "");
  if (NONE_WORDS.has(s)) return null;
  const m = s.match(/^(\d+(?:\.\d+)?)\s*([km]?)$/);
  if (!m) return null;
  const n = Number(m[1]) * { "": 1, k: 1_000, m: 1_000_000 }[m[2]];
  return n > 0 ? Math.trunc(n) : null;
}

/** ISO timestamp from a transcript ('2026-11-15T16:41:04.953Z') → Date. */
export function parseTs(s) {
  if (!s || typeof s !== "string") return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** STATE.md date ('2026-11-15 14:32', local time) → Date. */
export function parseLocal(s) {
  if (!s) return null;
  s = String(s).trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
  return parseTs(s);
}

export function fmtDur(sec) {
  if (sec === null || sec === undefined) return "n/a";
  sec = Math.round(sec);
  if (sec < 60) return `${sec}s`;
  const mins = Math.floor(sec / 60);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h ? `${h}h${String(m).padStart(2, "0")}` : `${m}m`;
}

export function fmtTok(n) {
  if (n === null || n === undefined) return "n/a";
  if (n < 1000) return String(Math.trunc(n));
  if (n < 1_000_000) return `${(n / 1000).toFixed(1)}k`.replace(".0k", "k");
  return `${(n / 1_000_000).toFixed(1)}M`.replace(".0M", "M");
}

const pct = (x) => `${Math.round(x * 100)}%`;

// ---------- state / config ----------

export function readState(d) {
  const out = {};
  const f = path.join(d, "STATE.md");
  if (!isFile(f)) return out;
  for (const line of readText(f).split(/\r?\n/)) {
    if (line.startsWith("## ")) break;
    const m = line.match(KV_RE);
    if (m) out[m[1].toLowerCase()] = m[2].trim();
  }
  if ("fase" in out && !("phase" in out)) out.phase = out.fase;
  return out;
}

const FINAL = new Set(["DONE", "PARTIAL", "BLOCKED", "PAUSED", "PARCIAL", "BLOQUEADO", "PAUSADO", "CONCLUIDO", "CONCLUÍDO", "FEITO"]);
const isFinal = (state) => FINAL.has(String(state.status || "").toUpperCase());
const AUTO_NEXT = /^- (?:every step done: phase 4 \(verification\)|todos os passos feitos: fase 4 \(verificação\))[^\n]*$/m;

/**
 * A DONE run whose "Next step" still holds what plan.mjs wrote when the last step finished ("every step done:
 * phase 4 …") gets an honest one: nothing left (both datasul-consult runs ended pointing at phase 4).
 * Anything the agent wrote there itself is kept, and so is every other status (PAUSED keeps its resume pointer).
 */
export function closeNextStep(d) {
  const f = path.join(d, "STATE.md");
  if (!isFile(f) || !/^(DONE|CONCLUIDO|CONCLUÍDO|FEITO)$/i.test(String(readState(d).status || ""))) return false;
  const text = readText(f);
  const head = text.match(/^## (next step|próximo passo|proximo passo)\s*$/im);
  if (!head) return false;
  const rest = text.slice(head.index + head[0].length);
  const end = rest.search(/\n## /);
  const body = end === -1 ? rest : rest.slice(0, end);
  if (!AUTO_NEXT.test(body)) return false;
  const pt = /todos os passos feitos/.test(body);
  const line = pt ? "- nenhum: run concluída (DONE) — veja REPORT.md" : "- none: the run is finished (DONE) — see REPORT.md";
  fs.writeFileSync(f, text.slice(0, head.index + head[0].length) + body.replace(AUTO_NEXT, line) + (end === -1 ? "" : rest.slice(end)), "utf8");
  return true;
}

function cfg(d, dotted, dflt = null) {
  const v = cfgGet(dotted, projectRoot(d), null);
  return v === null || v === "" ? dflt : v;
}

// ---------- sessions and transcripts ----------

const ls = (dir) => {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
};

/** Bind sessions whose transcript shows a pending attach token (session.mjs). True when meta changed. */
function resolveClaims(d, meta) {
  if (!meta.claims?.length) return false;
  const oldest = Math.min(...meta.claims.map((c) => Date.parse(c.at) || Date.now())) - 60_000;
  const want = ENV_PROVIDER[resolveEnvironment(projectRoot(d))[0]];
  let changed = false;
  for (const prov of want ? [PROVIDERS[want]] : Object.values(PROVIDERS)) {
    for (const cand of prov.recent(oldest)) {
      if (hasSession(meta, cand.id)) continue;
      if (bindFromTranscript(meta, cand)) changed = true;
      if (!meta.claims.length) return changed;
    }
  }
  return changed;
}

/** [{file, kind: 'main' | 'subagent', info, provider, session}] for the sessions attached to the run. */
function transcriptFiles(meta) {
  const files = [];
  const seen = new Set();
  for (const s of meta.sessions || []) {
    if (!SID_RE.test(String(s.id ?? ""))) continue;
    const provider = providerOf(s);
    for (const f of provider.locate(s)) {
      if (seen.has(f.file)) continue;
      seen.add(f.file);
      files.push({ ...f, provider, session: s.id });
    }
  }
  return files;
}

/** Sum of the gaps between consecutive events, ignoring idle gaps (> IDLE_GAP_S). */
function activeSeconds(stamps) {
  const s = [...stamps].sort((a, b) => a - b);
  let total = 0;
  for (let i = 1; i < s.length; i++) {
    const g = (s[i] - s[i - 1]) / 1000;
    if (g <= IDLE_GAP_S) total += g;
  }
  return total;
}

// cache_write_1h: the part of the cache writes made with the 1-hour TTL (priced 2×, not 1.25×)
const tokenRow = (r) => ({ input: r.input, output: r.output, cache_write: r.cache_write, cache_write_1h: r.cache_write_1h || 0,
  cache_read: r.cache_read, tokens: r.input + r.output + r.cache_write });

function add(acc, row) {
  for (const [k, v] of Object.entries(row)) acc[k] = (acc[k] || 0) + v;
}

// ---------- what the context costs ----------

/**
 * Every request re-reads the whole context, so what a run costs is mostly context size × requests, not the
 * "tokens" total (input + output + cache writes). In billing-e2e-realistic: 396k tokens, 44M of context read
 * by the main session alone — 92k of it was there before the first word (system prompt, tools, MCP servers,
 * skills), re-read by each of its 209 requests: 43% of everything it read.
 */
export function contextStats(mains, subagents) {
  const agents = [...mains.map((m) => ({ ...m, kind: "main" })), ...subagents.map((x) => ({ ...x, kind: "subagent" }))]
    .filter((a) => a.requests > 0 && a.ctx_start);
  const read = agents.reduce((s, a) => s + a.context_read, 0);
  if (!read) return null;
  const fixed = agents.reduce((s, a) => s + a.ctx_start * a.requests, 0);
  const main = agents.filter((a) => a.kind === "main");
  const sub = agents.filter((a) => a.kind === "subagent");
  return {
    read, requests: agents.reduce((s, a) => s + a.requests, 0),
    fixed, fixed_pct: Math.round((fixed / read) * 100),
    main_start: main.length ? Math.max(...main.map((a) => a.ctx_start)) : null,
    main_base: main.some((a) => a.ctx_base) ? Math.max(...main.map((a) => a.ctx_base || 0)) : null,
    sub_start: sub.length ? Math.round(sub.reduce((s, a) => s + a.ctx_start, 0) / sub.length) : null,
  };
}

// relative prices, input = 1, for a model with no row of its own in cachewatch.mjs (weightsFor)
export const DEFAULT_COST_WEIGHTS = weightsFor("");

/** The keys `usage.cost_weights.*` sets: they replace that weight for every model. */
function costOverride(d) {
  const o = {};
  for (const k of Object.keys(DEFAULT_COST_WEIGHTS)) {
    const v = parseFloat(cfg(d, `usage.cost_weights.${k}`, ""));
    if (Number.isFinite(v) && v >= 0) o[k] = v;
  }
  return o;
}

/**
 * The run's cost in input-token equivalents, and how much of it is cache reads. Each model is weighed with its
 * own prices (cachewatch.mjs weightsFor: Opus/Sonnet 5.5 read 0.05×, Fable 0.025×…), 1-hour writes at 2×.
 * It adds equivalents of different models: it says where the cost is, it is not a bill.
 */
export function relativeCost(byModel, override = {}) {
  const part = { input: 0, output: 0, cache_write: 0, cache_read: 0 };
  for (const [model, u] of Object.entries(byModel)) {
    const w = weightsFor(model, override);
    const w1h = Math.min(u.cache_write_1h || 0, u.cache_write || 0);
    part.input += (u.input || 0) * w.input;
    part.output += (u.output || 0) * w.output;
    part.cache_write += ((u.cache_write || 0) - w1h) * w.cache_write + w1h * w.cache_write_1h;
    part.cache_read += (u.cache_read || 0) * w.cache_read;
  }
  const total = Object.values(part).reduce((a, b) => a + b, 0);
  return { total: Math.round(total), cache_read_pct: total ? Math.round((part.cache_read / total) * 100) : 0, override };
}

// ---------- measure ----------

function limits(d, state) {
  const own = (v) => v !== undefined && String(v).trim() !== "";
  const timeS = parseDuration(own(state.budget_time) ? state.budget_time : cfg(d, "limits.max_duration", DEFAULT_BUDGET.time));
  const tokens = parseTokens(own(state.budget_tokens) ? state.budget_tokens : cfg(d, "limits.max_tokens", DEFAULT_BUDGET.tokens));
  let warn = parseFloat(cfg(d, "limits.budget_warn_at", 0.8));
  if (!(warn > 0 && warn < 1)) warn = 0.8;
  return { time_s: timeS, tokens, warn_at: warn };
}

export function measure(d, meta = null, now = null) {
  meta = meta || loadMeta(d);
  const state = readState(d);
  now = now || new Date();
  let started = parseLocal(state.started) || parseLocal(state.updated);
  if (!started) { // older run without `started`: first LOG/STATE file time
    const times = ls(d).filter((n) => n.endsWith(".md")).map((n) => fs.statSync(path.join(d, n)).mtimeMs);
    started = times.length ? new Date(Math.min(...times)) : now;
  }
  const since = parseLocal(state.budget_since) || started;
  const until = isFinal(state) ? parseTs(meta.ended) : null; // set by checkpoint()
  const end = until && until >= started ? until : now;

  const files = transcriptFiles(meta);
  const allEvents = [];
  const winEvents = [];
  const byModel = {};
  const total = {};
  const windowAcc = {};
  const main = {};
  const mains = new Map(); // per main session: a resumed run has one main card per session
  const subagents = [];
  const counted = new Set(); // a resumed session may repeat messages in a second file
  const scans = [];
  const override = costOverride(d);
  const cache = { events: [], nocache: [] };
  for (const { file, kind, info, provider, session } of files) {
    // `ended` is stored to the second: count everything written within that second
    const { events, rows, lines, skipped, untracked = 0 } = provider.scan(file, started.getTime(), until ? until.getTime() + 999 : null);
    // loops, not push(...events): spreading >~120k items throws RangeError on long transcripts
    let lo = Infinity;
    let hi = -Infinity;
    for (const e of events) {
      allEvents.push(e);
      if (e >= since.getTime()) winEvents.push(e);
      if (e < lo) lo = e;
      if (e > hi) hi = e;
    }
    const acc = {};
    const perModel = {};
    let n = 0;
    let firstReq = null; // the context of this agent's first request: what it carried before doing anything
    let ctxRead = 0;
    const kept = [];
    for (const r of rows) {
      const k = `${session}|${kind === "subagent" ? info.id : ""}|${r.key}`;
      if (counted.has(k)) continue;
      counted.add(k);
      kept.push(r);
      n++;
      const row = tokenRow(r);
      add((byModel[r.model] ??= {}), row);
      add(total, row);
      add(acc, row);
      perModel[r.model] = (perModel[r.model] || 0) + row.tokens;
      const ctx = (row.input || 0) + (row.cache_write || 0) + (row.cache_read || 0);
      ctxRead += ctx;
      if (ctx > 0 && (!firstReq || r.ts < firstReq.ts)) firstReq = { ts: r.ts, ctx };
      if (r.ts >= since.getTime()) add(windowAcc, row);
    }
    scans.push({ file, provider: provider.name, kind, session, lines, skipped, model_calls: n, untracked });
    // cold cache rebuilds in this transcript: when, why, what they cost (compactions read only when needed)
    const agent = kind === "main" ? "main" : "subagent";
    const label = kind === "main" ? `main ${String(session).slice(0, 8)}` : (info.description || info.id || "subagent").slice(0, 60);
    const ce = cacheEvents(kept, { override,
      compactions: () => { try { return provider.context?.(file)?.compactions || []; } catch { return []; } } });
    for (const e of ce.events) cache.events.push({ ...e, agent, session, label });
    if (ce.nocache) cache.nocache.push(label);
    if (kind === "main") {
      add(main, acc);
      // the session's very first request (before the run, too): the fixed part — system prompt, tools, MCP, skills
      let base = null;
      try {
        const c = typeof provider.context === "function" ? provider.context(file) : null;
        base = c?.series?.[0]?.[1] || null;
      } catch {
        base = null;
      }
      const m = mains.get(session) || { session, tokens: 0, cache_read: 0, perModel: {}, requests: 0, context_read: 0, ctx_start: null, startTs: null };
      m.tokens += acc.tokens || 0;
      m.cache_read += acc.cache_read || 0;
      m.requests += n;
      m.context_read += ctxRead;
      if (firstReq && (m.startTs === null || firstReq.ts < m.startTs)) [m.startTs, m.ctx_start] = [firstReq.ts, firstReq.ctx];
      if (base && (!m.ctx_base || base < m.ctx_base)) m.ctx_base = base;
      for (const [k, v] of Object.entries(perModel)) m.perModel[k] = (m.perModel[k] || 0) + v;
      mains.set(session, m);
    }
    else if (n || events.length) { // a transcript without token fields (older agents, the Antigravity IDE) still proves the subagent ran
      const top = Object.entries(perModel).sort((a, b) => b[1] - a[1])[0];
      subagents.push({
        id: info.id || "", description: info.description || "", type: info.type || "",
        model: top ? top[0] : "?", provider: provider.name,
        tokens: acc.tokens || 0, cache_read: acc.cache_read || 0,
        requests: n, context_read: ctxRead, ctx_start: firstReq ? firstReq.ctx : null,
        duration_s: events.length > 1 ? (hi - lo) / 1000 : 0,
        // when it ran (ms): plan.mjs and verification.mjs match subagents to the steps and rounds that claim one
        start: events.length ? lo : null, end: events.length ? hi : null,
        file, // its transcript: verification.mjs reads a verifier's answer from it, verbatim
      });
    }
  }

  const hasData = allEvents.length > 0; // a transcript of an attached session was found and read
  // some agent versions write the steps without token counts: that is "n/a", never zero
  const untracked = scans.reduce((n, x) => n + x.untracked, 0);
  const hasTokens = hasData && (counted.size > 0 || untracked === 0);
  const wall = (end - started) / 1000;
  const result = {
    source: hasData ? "transcripts" : "clock",
    providers: [...new Set(scans.map((x) => x.provider))],
    started: isoLocal(started, "minutes"),
    budget_since: since.getTime() !== started.getTime() ? isoLocal(since, "minutes") : null,
    wall_s: wall,
    active_s: hasData ? activeSeconds(allEvents) : wall,
    tokens: hasTokens ? total.tokens || 0 : null,
    cache_read: hasTokens ? total.cache_read || 0 : null,
    main_tokens: hasTokens ? main.tokens || 0 : null,
    // the model that spent most in each main session ("?" when its transcript has no token fields)
    mains: [...mains.values()].map(({ perModel, startTs, ...m }) => ({
      ...m, tokens: hasTokens ? m.tokens : null,
      model: Object.entries(perModel).sort((a, b) => b[1] - a[1])[0]?.[0] || "?",
    })),
    untracked_calls: untracked,
    by_model: byModel,
    subagents: subagents.sort((a, b) => b.tokens - a.tokens),
    sessions: meta.sessions.map((s) => s.id ?? null),
    context: hasTokens ? contextStats([...mains.values()], subagents) : null,
    cost: hasTokens ? relativeCost(byModel, override) : null,
    cache: hasTokens ? { ...cache, events: cache.events.sort((a, b) => a.ts - b.ts), summary: summarize(cache.events) } : null,
    window: {
      active_s: hasData ? activeSeconds(winEvents) : (end - since) / 1000,
      tokens: hasTokens ? windowAcc.tokens || 0 : null,
    },
    phase: state.phase || "?",
    scans,
  };
  const lim = limits(d, state);
  result.limits = lim;
  result.budget = budgetStatus(result, lim);
  result.phases = phaseTable(meta, result);
  return result;
}

function budgetStatus(r, lim) {
  const frT = lim.time_s ? r.window.active_s / lim.time_s : null;
  const frK = lim.tokens && r.window.tokens !== null ? r.window.tokens / lim.tokens : null;
  const fracs = [frT, frK].filter((f) => f !== null);
  let status;
  if (!fracs.length) status = "NONE";
  else if (Math.max(...fracs) >= 1) status = "EXCEEDED";
  else if (Math.max(...fracs) >= lim.warn_at) status = "WARN";
  else status = "OK";
  const reason = status === "EXCEEDED" ? ((frT || 0) >= 1 ? "time_limit" : "token_limit") : null;
  return { status, time_frac: frT, tokens_frac: frK, reason };
}

/** Per-phase active time and tokens from the snapshots taken at each phase change. */
function phaseTable(meta, r) {
  const snaps = meta.phases || [];
  if (!snaps.length) return [];
  const rows = new Map();
  // whatever happened before the first snapshot belongs to the first recorded phase
  const marks = [{ ...snaps[0], tokens: 0, active_s: 0 }, ...snaps.slice(1), { phase: null, tokens: r.tokens || 0, active_s: r.active_s }];
  for (let i = 0; i + 1 < marks.length; i++) {
    const [a, b] = [marks[i], marks[i + 1]];
    if (!rows.has(a.phase)) rows.set(a.phase, { phase: a.phase, active_s: 0, tokens: 0 });
    const row = rows.get(a.phase);
    row.active_s += Math.max(0, (b.active_s || 0) - (a.active_s || 0));
    row.tokens += Math.max(0, (b.tokens || 0) - (a.tokens || 0));
  }
  return [...rows.values()];
}

// ---------- side effects for --check / the hook ----------

function appendLog(d, title, body = "") {
  const f = path.join(d, "LOG.md");
  if (!isFile(f)) return;
  try {
    fs.appendFileSync(f, `\n## ${fmtLocal()} — ${title}\n` + (body ? body + "\n" : ""), "utf8");
  } catch {
    /* ignore */
  }
}

/**
 * Snapshot the phase, mark the end of a finished run (the first checkpoint that sees a final
 * status; the stop hook moves it to the end of that turn), log phase changes and budget alerts in
 * LOG.md. Attaches `sid` when given (the stop hook passes the session it already knows owns the
 * run), or the current agent session with `attach: true` (`--check`, run by the working agent).
 * Returns measure().
 */
export function checkpoint(d, sid = null, transcriptPath = null, { attach: attachCurrent = false, provider = null, turnEnd = false } = {}) {
  const meta = loadMeta(d);
  let changed = false;
  if (sid) changed = addSession(meta, { id: sid, provider: provider || "claude", transcript: transcriptPath });
  else if (attachCurrent) {
    const cur = currentSession();
    if (cur) changed = addSession(meta, cur);
  }
  changed = resolveClaims(d, meta) || changed;
  const final = isFinal(readState(d));
  if (final) closeNextStep(d);
  if (final && !meta.ended) {
    meta.ended = isoLocal();
    changed = true;
  } else if (final && turnEnd && !meta.ended_at_turn_end) {
    // the stop hook, at the end of the turn in which the run got its final status: the report
    // written to the user after the status was set belongs to the run too. Only once — later
    // turns of the same session are other work.
    meta.ended = isoLocal();
    meta.ended_at_turn_end = true;
    changed = true;
  } else if (!final && "ended" in meta) { // resumed
    if (meta.ended) changed = true;
    delete meta.ended;
    delete meta.ended_at_turn_end;
  }
  if (final && turnEnd && !meta.ended_at_turn_end) {
    meta.ended_at_turn_end = true;
    changed = true;
  }
  const r = measure(d, meta);
  const phase = r.phase;
  const snaps = meta.phases;
  if (!snaps.length || snaps.at(-1).phase !== phase) {
    const prev = snaps.length ? snaps.at(-1).phase : null;
    snaps.push({ phase, at: isoLocal(), tokens: r.tokens || 0, active_s: Math.round(r.active_s * 10) / 10 });
    changed = true;
    if (prev) appendLog(d, `usage: ${prev} → ${phase}`, `Total so far: ${totalsLine(r)}.`);
    r.phases = phaseTable(meta, r);
  }
  const st = r.budget.status;
  if ((st === "WARN" || st === "EXCEEDED") && meta.budget_logged !== st + (r.budget_since || "")) {
    meta.budget_logged = st + (r.budget_since || "");
    changed = true;
    appendLog(d, `BUDGET ${st}`, `${budgetLine(r)}. ${advice(st)}`);
  }
  if (changed) saveMeta(d, meta);
  return r;
}

const ID = "(?:T\\d+(?:\\.\\d+)*|D\\d+)";
const ID_LIST = new RegExp(`\\b${ID}(?:\\s*[,\\s]\\s*${ID})*\\b`, "g");

/** Dedupe key of a warning: its text with every id list replaced by `<ids>`, plus the ids it names. */
export function warningKey(w) {
  const ids = [];
  const key = w.replace(ID_LIST, (m) => { ids.push(...m.split(/[,\s]+/).filter(Boolean)); return "<ids>"; });
  return { key, ids };
}

/**
 * `usage.mjs --check`, also run by `plan.mjs done` (one tool call less per step: each call re-reads the whole
 * context). Seals the contract once the gate is recorded, snapshots the phase, prints the budget line and the
 * warnings. A warning already shown in this run is repeated as one short line — the same paragraph after every
 * step only grows the context (`--all-warnings` prints them in full).
 */
export async function budgetCheck(d, { session = null, allWarnings = false } = {}) {
  const out = [];
  if (!session && !currentSession()) {
    // this agent does not export its session id: leave a one-time token in the transcript instead
    const meta = loadMeta(d);
    if (!meta.sessions.length && !meta.claims.length) out.push(attach(d).line);
  }
  try { // seal the contract as soon as the gate is recorded, without relying on the agent to remember
    (await import("./guard.mjs")).autoSeal(d);
  } catch {
    /* integrity checks are additive: never break the budget check */
  }
  const r = checkpoint(d, session?.id || null, null, { attach: true, provider: session?.provider });
  out.push(checkLine(r));
  const warnings = [];
  try {
    for (const x of (await import("./waves.mjs")).planWarnings(d)) warnings.push(x);
    // hooks installed by an older version: the stop hook alone lets the main session do the parallel work itself
    const root = projectRoot(d);
    const missing = missingHooks(root, resolveEnvironment(root)[0]);
    if (missing.length) warnings.push(`the ${missing.join(", ")} is not installed — \`bash ${path.join(SCRIPTS_DIR, "install-hook.sh")}\`, then start a new session`);
    for (const e of r.cache?.events || []) {
      if (e.agent !== "main" || !AVOIDABLE.has(e.cause)) continue;
      warnings.push(`cache rebuilt in the main session at ${fmtLocal(new Date(e.ts)).slice(11)} — ${e.cause} (${e.detail}): ` +
        `${fmtTok(e.rewritten)} written again (≈ ${fmtTok(e.extra_cost)} extra input-token equivalents). Keep model, effort and ` +
        `fast mode as they were at the gate; for cheaper work spawn a subagent with its model (references/token-economy.md)`);
    }
  } catch {
    /* scheduling hints never break the budget check */
  }
  if (!warnings.length) return out;
  const meta = loadMeta(d);
  const seen = new Set(meta.warned || []);
  const shownIds = meta.warned_ids || {};
  const again = [];
  const fresh = [];
  for (const w of warnings) {
    const { key, ids } = warningKey(w);
    const known = shownIds[key];
    const old = seen.has(w) || (known && ids.every((i) => known.includes(i)));
    if (allWarnings || !old) out.push(`WARNING: ${w}`);
    else again.push(w);
    if (!old) fresh.push({ w, key, ids });
  }
  if (again.length) {
    out.push(`WARNING (still open, shown before): ${again.map((w) => w.replace(/\s*[—:(].*$/, "").slice(0, 70)).join(" · ")} — \`usage.mjs --check --all-warnings\` for the text`);
  }
  if (fresh.length) {
    meta.warned = [...seen, ...fresh.map((f) => f.w)].slice(-50);
    const next = { ...shownIds };
    for (const f of fresh) next[f.key] = [...new Set([...(next[f.key] || []), ...f.ids])];
    meta.warned_ids = Object.fromEntries(Object.entries(next).slice(-50));
    saveMeta(d, meta);
  }
  return out;
}

// ---------- output ----------

export function totalsLine(r) {
  let s = `${fmtDur(r.active_s)} active`;
  if (r.tokens !== null) s += ` · ${fmtTok(r.tokens)} tok`;
  return s;
}

export function budgetLine(r) {
  const { limits: lim, budget: b, window: w } = r;
  const parts = [];
  if (lim.time_s) parts.push(`active ${fmtDur(w.active_s)}/${fmtDur(lim.time_s)} (${pct(b.time_frac)})`);
  else parts.push(`active ${fmtDur(w.active_s)} (no time limit)`);
  if (lim.tokens) {
    if (w.tokens === null) parts.push(`tokens n/a/${fmtTok(lim.tokens)} (no token data — token limit not enforceable)`);
    else parts.push(`tokens ${fmtTok(w.tokens)}/${fmtTok(lim.tokens)} (${pct(b.tokens_frac)})`);
  } else {
    parts.push(w.tokens === null ? "tokens n/a (no token limit)" : `tokens ${fmtTok(w.tokens)} (no token limit)`);
  }
  return parts.join(" · ");
}

export function advice(status) {
  return {
    WARN: "Wrap up: finish the current task, start no new stage, verify what exists and write the report.",
    EXCEEDED: "Stop at the next clean point: status PAUSED + stop_reason in STATE.md, " +
      "REPORT.md with `usage.mjs --markdown`, precise Next step.",
  }[status] || "";
}

export function checkLine(r) {
  const st = r.budget.status;
  let s = `budget: ${st} — ${budgetLine(r)}`;
  if (st === "EXCEEDED") s += ` [${r.budget.reason}]`;
  const a = advice(st);
  return s + (a ? ` → ${a}` : "");
}

export function statusLine(r) {
  const b = r.budget.status;
  return `${totalsLine(r)} — ` + (b === "NONE" ? "no budget" : `budget ${b}: ${budgetLine(r)}`);
}

export const oneline = (r) => `${fmtDur(r.active_s)} · ` + (r.tokens !== null ? `${fmtTok(r.tokens)} tok` : "tokens n/a");

export function markdown(r) {
  const out = ["## Usage", ""];
  const tok = r.tokens !== null
    ? `${fmtTok(r.tokens)} (input + output + cache writes; cache reads ${fmtTok(r.cache_read)} not counted)`
    : r.source === "transcripts" ? "n/a (this agent version writes no token counts to its transcript)"
      : "n/a (no transcript of an attached session — see `usage.mjs --doctor`)";
  out.push(`- **Active time:** ${fmtDur(r.active_s)} (wall clock ${fmtDur(r.wall_s)} since start)`);
  out.push(`- **Tokens:** ${tok}`);
  for (const l of costLines(r)) out.push(`- ${l}`);
  if (r.subagents.length && r.tokens !== null) {
    const sub = r.subagents.reduce((s, x) => s + x.tokens, 0);
    out.push(`- **Main session vs subagents:** ${fmtTok(r.main_tokens)} / ${fmtTok(sub)} (${r.subagents.length} subagent(s))`);
  }
  if (r.limits.time_s || r.limits.tokens) {
    const since = r.budget_since ? ` since ${r.budget_since}` : "";
    out.push(`- **Budget${since}:** ${budgetLine(r)} — ${r.budget.status}`);
  } else {
    out.push("- **Budget:** no limits");
  }
  out.push(`- **Source:** ${sourceLine(r)}`);
  if (r.phases.length) {
    out.push("", "| Phase | Active | Tokens |", "|---|---|---|");
    for (const p of r.phases) out.push(`| ${p.phase} | ${fmtDur(p.active_s)} | ${fmtTok(p.tokens)} |`);
  }
  const models = Object.entries(r.by_model).sort((a, b) => b[1].tokens - a[1].tokens);
  if (models.length) {
    out.push("", "| Model | Input | Output | Cache writes | Cache reads | Tokens |", "|---|---|---|---|---|---|");
    for (const [m, u] of models) {
      out.push(`| ${m} | ${fmtTok(u.input)} | ${fmtTok(u.output)} | ${fmtTok(u.cache_write)} | ${fmtTok(u.cache_read)} | ${fmtTok(u.tokens)} |`);
    }
  }
  if (r.subagents.length) {
    out.push("", "| Subagent | Type | Model | Tokens | Duration |", "|---|---|---|---|---|");
    for (const s of r.subagents.slice(0, 20)) {
      const desc = (s.description || s.id).replace(/\|/g, "/").slice(0, 60);
      out.push(`| ${desc} | ${s.type || "-"} | ${s.model} | ${fmtTok(s.tokens)} | ${fmtDur(s.duration_s)} |`);
    }
    if (r.subagents.length > 20) out.push(`| … ${r.subagents.length - 20} more | | | | |`);
  }
  return out.join("\n");
}

/** "Relative cost" and "Context" lines (markdown bold labels); [] without token data. */
export function costLines(r, { bold = true } = {}) {
  const b = (x) => (bold ? `**${x}:**` : `${x}:`);
  const out = [];
  if (r.cost) {
    const o = Object.entries(r.cost.override || {}).map(([k, v]) => `${k} ${v}`).join(", ");
    out.push(`${b("Relative cost")} ≈ ${fmtTok(r.cost.total)} input-token equivalents — ${r.cost.cache_read_pct}% of it cache reads ` +
      `(each model at its own prices, input 1: cache read 0.025–0.1, cache write 1.25 or 2 for 1-hour, output 5` +
      `${o ? `; overridden: ${o}` : ""}; \`usage.cost_weights\`)`);
  }
  const cl = cacheLine(r);
  if (cl) out.push(`${b("Cache misses")} ${cl}`);
  const c = r.context;
  if (c) {
    const parts = [];
    if (c.main_start) {
      const prior = c.main_base && c.main_start - c.main_base > 2000 ? `, ${fmtTok(c.main_start - c.main_base)} of it conversation from before the run` : "";
      parts.push(`main session ${fmtTok(c.main_start)}${c.main_base ? ` (fixed start ${fmtTok(c.main_base)}: system prompt, tools, MCP servers, skills${prior})` : ""}`);
    }
    if (c.sub_start) parts.push(`subagents ~${fmtTok(c.sub_start)} each`);
    out.push(`${b("Context")} ${fmtTok(c.read)} read over ${c.requests} request(s). Carried in before any run work: ${parts.join("; ")} — ` +
      `re-read by every request, ${c.fixed_pct}% of all context read${c.fixed_pct >= 30 ? " (what it is and how to turn off what the project does not use: `footprint.mjs`)" : ""}`);
  }
  return out;
}

/** "3 rebuild(s) — model switch 1, cache expired 2 · 300k re-written · ≈ 340k extra … Worst: …"; null when none. */
export function cacheLine(r) {
  const c = r.cache;
  if (!c || (!c.summary.count && !c.nocache.length)) return null;
  const parts = [];
  if (c.summary.count) {
    const s = c.summary;
    const causes = Object.entries(s.by_cause).sort((a, b) => b[1].extra_cost - a[1].extra_cost).map(([k, v]) => `${k} ${v.events}`).join(", ");
    const worst = s.worst.slice(0, 3).map((e) => `${fmtLocal(new Date(e.ts)).slice(11)} ${e.label} ${e.cause}${e.detail ? ` (${e.detail})` : ""} ${fmtTok(e.rewritten)}`).join("; ");
    parts.push(`${s.count} rebuild(s) of the prompt cache — ${causes} · ${fmtTok(s.rewritten)} re-written · ≈ ${fmtTok(s.extra_cost)} extra ` +
      `input-token equivalents. Worst: ${worst}`);
  }
  if (c.nocache.length) parts.push(`no prompt cache at all in: ${c.nocache.slice(0, 5).join(", ")} (Gemini CLI with OAuth does not cache)`);
  return parts.join(" · ") + " — what rebuilds it and how to avoid it: references/token-economy.md";
}

export function sourceLine(r) {
  if (r.source !== "transcripts") return "wall clock only (no transcript of an attached session; tokens n/a)";
  const names = r.providers.map((p) => PROVIDERS[p]?.label || p).join(" + ");
  let s = `${names}, ${r.sessions.length} session(s), ${r.scans.length} file(s)`;
  if (r.tokens === null) s += ` — time only: ${r.untracked_calls} model call(s) without token counts`;
  else if (r.untracked_calls) s += ` — ${r.untracked_calls} model call(s) without token counts are not in the total`;
  return s;
}

/** Where the numbers come from, and what could not be read. */
export function doctor(d) {
  const meta = loadMeta(d);
  const r = measure(d, meta);
  const [env, why] = resolveEnvironment(projectRoot(d));
  const out = [`usage doctor: ${d}`, `  environment: ${env} (${why})`];
  if (!meta.sessions.length) out.push("  sessions: none attached — run `node scripts/session.mjs attach` in the session doing the work");
  for (const s of meta.sessions) {
    const n = r.scans.filter((x) => x.session === s.id).length;
    out.push(`  session ${s.provider || "claude"}:${s.id} — ${n ? `${n} file(s)` : "TRANSCRIPT NOT FOUND"}`);
  }
  for (const x of r.scans) {
    out.push(`    ${x.kind.padEnd(8)} ${x.file}`);
    out.push(`             ${x.lines} line(s), ${x.model_calls} model call(s) counted, ${x.skipped} unparsable` +
      (x.untracked ? `, ${x.untracked} model call(s) WITHOUT token counts` : ""));
  }
  if (meta.claims.length) out.push(`  pending attach claims: ${meta.claims.length}`);
  out.push(`  source: ${sourceLine(r)}`);
  out.push(`  total: ${totalsLine(r)}` + (r.tokens !== null ? ` · cache reads ${fmtTok(r.cache_read)} (not counted)` : ""));
  out.push("  " + checkLine(r));
  return out.join("\n");
}

export function human(r) {
  const lines = [`usage: ${totalsLine(r)} (wall clock ${fmtDur(r.wall_s)} since ${r.started})`];
  if (r.tokens !== null) lines.push(`  cache reads (not counted): ${fmtTok(r.cache_read)} · sessions: ${r.sessions.length}`);
  for (const l of costLines(r, { bold: false })) lines.push(`  ${l}`);
  lines.push("  " + checkLine(r));
  for (const p of r.phases) lines.push(`  phase ${p.phase}: ${fmtDur(p.active_s)} · ${fmtTok(p.tokens)} tok`);
  for (const [m, u] of Object.entries(r.by_model).sort((a, b) => b[1].tokens - a[1].tokens)) {
    lines.push(`  model ${m}: ${fmtTok(u.tokens)} tok (in ${fmtTok(u.input)}, out ${fmtTok(u.output)}, cache w ${fmtTok(u.cache_write)})`);
  }
  for (const s of r.subagents.slice(0, 10)) {
    lines.push(`  subagent [${s.model}] ${(s.description || s.id).slice(0, 60)}: ${fmtTok(s.tokens)} tok, ${fmtDur(s.duration_s)}`);
  }
  return lines.join("\n");
}

async function main(argv) {
  let session = null;
  const i = argv.indexOf("--session");
  if (i >= 0) {
    const v = argv[i + 1] || "";
    const m = v.match(/^([a-z]+):(.+)$/);
    session = m && PROVIDER_NAMES.includes(m[1]) ? { provider: m[1], id: m[2] } : { provider: currentSession()?.provider || "claude", id: v };
    argv = [...argv.slice(0, i), ...argv.slice(i + 2)];
  }
  const args = argv.filter((a) => !a.startsWith("--"));
  const base = args[0] || process.cwd();
  const d = findStateDir(base);
  if (!d) {
    console.log(`no long-run state (.longrun/STATE.md) in ${resolvePath(base)} or above`);
    return 1;
  }
  if (argv.includes("--doctor")) {
    console.log(doctor(d));
    return 0;
  }
  if (argv.includes("--json")) {
    console.log(JSON.stringify(measure(d), null, 2));
    return 0;
  }
  const check = argv.includes("--check");
  if (check) {
    for (const l of await budgetCheck(d, { session, allWarnings: argv.includes("--all-warnings") })) console.log(l);
    return 0;
  }
  const r = checkpoint(d, session?.id || null, null, { attach: false, provider: session?.provider });
  if (argv.includes("--markdown")) console.log(markdown(r));
  else if (argv.includes("--oneline")) console.log(oneline(r));
  else console.log(human(r));
  return 0;
}

if (isMain(import.meta.url)) main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
