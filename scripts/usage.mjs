#!/usr/bin/env node
/**
 * Time and token usage of a smart-long-run task, and its budget.
 *
 * Usage:
 *   node usage.mjs [dir]               human-readable summary
 *   node usage.mjs [dir] --check       one-line budget status (run it after every step)
 *   node usage.mjs [dir] --markdown    "## Usage" block for REPORT.md
 *   node usage.mjs [dir] --oneline     "2h10 · 1.9M tok", for the memory Run History
 *   node usage.mjs [dir] --json        JSON (read-only)
 *   --session <id>                     session to register (default: $CLAUDE_CODE_SESSION_ID)
 *
 * Every mode except --json is a checkpoint: it registers the current Claude Code session in
 * <state dir>/usage.json, snapshots the phase (per-phase table), marks the end of a finished run,
 * and appends phase changes and the first WARN / EXCEEDED to LOG.md.
 *
 * Source: Claude Code transcripts ($CLAUDE_CONFIG_DIR or ~/.claude)/projects/<slug>/<session>.jsonl
 * and <session>/subagents/agent-*.jsonl, where <slug> is the project path with every
 * non-alphanumeric character replaced by "-". Only entries since STATE.md `started` count.
 *
 * Token metric (budget): input + output + cache writes. Cache reads are reported apart and not
 * counted — in a long session they dominate and mostly re-read the same context.
 * Active time: sum of the gaps between transcript events, dropping gaps longer than 15 min
 * (waiting at the gate, the night between two sessions). Without transcripts (Claude app, other
 * agents): wall clock since `started`, tokens n/a.
 *
 * Budget: STATE.md `budget_time` / `budget_tokens` (set at the gate; "none" = no limit), else
 * config limits.max_duration / limits.max_tokens. Counted from `budget_since` (a resumed PAUSED
 * run) or `started`. Status: NONE | OK | WARN (>= limits.budget_warn_at, 0.8) | EXCEEDED.
 * Node.js 18+, built-in modules only.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ancestors, get as cfgGet, projectRoot, resolvePath } from "./config_get.mjs";
import { fmtLocal, isDir, isFile, isMain, isoLocal, readText } from "./lib.mjs";
import { findStateDir } from "./statedir.mjs";

const IDLE_GAP_S = 15 * 60;
const META_FILE = "usage.json";
const KV_RE = /^\s*([a-z_]+)\s*:\s*([^#\n]*?)\s*(?:#.*)?$/i;
const EVENT_RE = /"type"\s*:\s*"(?:user|assistant)"/;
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

const FINAL = new Set(["DONE", "PARTIAL", "BLOCKED", "PAUSED", "PARCIAL", "BLOQUEADO", "PAUSADO"]);
const isFinal = (state) => FINAL.has(String(state.status || "").toUpperCase());

function cfg(d, dotted, dflt = null) {
  const v = cfgGet(dotted, projectRoot(d), null);
  return v === null || v === "" ? dflt : v;
}

export function loadMeta(d) {
  try {
    const data = JSON.parse(readText(path.join(d, META_FILE)));
    if (data && typeof data === "object" && !Array.isArray(data)) {
      data.sessions ??= [];
      data.phases ??= [];
      return data;
    }
  } catch {
    /* fall through */
  }
  return { sessions: [], phases: [] };
}

function saveMeta(d, meta) {
  try {
    fs.writeFileSync(path.join(d, META_FILE), JSON.stringify(meta, null, 1), "utf8");
  } catch {
    /* ignore */
  }
}

/** Remember which Claude Code sessions belong to this run. Returns true if meta changed. */
function registerSession(meta, sid = null, transcriptPath = null) {
  sid = sid || process.env.CLAUDE_CODE_SESSION_ID;
  if (!sid || !SID_RE.test(sid)) return false;
  if (meta.sessions.some((s) => s.id === sid)) return false;
  const entry = { id: sid, registered: isoLocal() };
  if (transcriptPath) entry.dir = path.dirname(transcriptPath);
  meta.sessions.push(entry);
  return true;
}

// ---------- transcripts ----------

const projectsBase = () => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), "projects");
const slug = (p) => String(p).replace(/[^A-Za-z0-9]/g, "-");
const ls = (dir) => {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
};

/** Transcript folder(s) of the project that holds the state dir (or one of its parents). */
function projectDirs(d) {
  const base = projectsBase();
  for (const cand of ancestors(path.dirname(path.resolve(d))).slice(0, 4)) {
    const found = [...new Set([cand, resolvePath(cand)])].map((v) => path.join(base, slug(v))).filter(isDir);
    if (found.length) return [...new Set(found)];
  }
  return [];
}

/** [{file, kind: 'main' | 'subagent', info}] */
function transcriptFiles(d, meta, started) {
  let mains = [];
  const sessions = (meta.sessions || []).filter((s) => SID_RE.test(String(s.id ?? "")));
  if (sessions.length) { // registered sessions, wherever Claude Code put them (subfolder cwd, worktree)
    const base = projectsBase();
    for (const s of sessions) {
      const hint = s.dir ? path.join(s.dir, `${s.id}.jsonl`) : null;
      let hit = hint && isFile(hint) ? hint : null;
      if (!hit) hit = ls(base).map((p) => path.join(base, p, `${s.id}.jsonl`)).find(isFile) || null;
      if (hit) mains.push(hit);
    }
  } else { // nothing registered yet: every session of this project touched since the run started
    const t0 = started ? started.getTime() : 0;
    for (const pd of projectDirs(d)) {
      for (const n of ls(pd)) {
        const f = path.join(pd, n);
        if (n.endsWith(".jsonl") && isFile(f) && fs.statSync(f).mtimeMs >= t0) mains.push(f);
      }
    }
  }
  mains = [...new Set(mains)];
  const files = [];
  for (const f of mains) {
    const stem = path.basename(f, ".jsonl");
    files.push({ file: f, kind: "main", info: { session: stem } });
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
  }
  return files;
}

/** Event timestamps (ms) and deduplicated assistant usage (by message id) in [since, until]. */
function scan(file, since, until = null) {
  const events = [];
  const msgs = new Map();
  let text;
  try {
    text = readText(file);
  } catch {
    return { events, msgs };
  }
  for (const line of text.split("\n")) {
    if (!EVENT_RE.test(line)) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    const ts = parseTs(o.timestamp);
    if (!ts || (since && ts < since) || (until && ts > until)) continue;
    if (o.type !== "user" && o.type !== "assistant") continue;
    events.push(ts.getTime());
    const m = o.message;
    if (o.type !== "assistant" || !m || typeof m !== "object" || !m.usage || typeof m.usage !== "object") continue;
    const mid = m.id || o.requestId || o.uuid || null;
    msgs.set(mid, { model: m.model || "?", usage: m.usage, ts: ts.getTime() }); // duplicates carry the same usage
  }
  return { events, msgs };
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

function usageRow(u) {
  const n = (k) => parseInt(u[k] || 0, 10) || 0;
  const i = n("input_tokens");
  const o = n("output_tokens");
  const cw = n("cache_creation_input_tokens");
  const cr = n("cache_read_input_tokens");
  return { input: i, output: o, cache_write: cw, cache_read: cr, tokens: i + o + cw };
}

function add(acc, row) {
  for (const [k, v] of Object.entries(row)) acc[k] = (acc[k] || 0) + v;
}

// ---------- measure ----------

function limits(d, state) {
  const t = state.budget_time;
  const k = state.budget_tokens;
  const timeS = t !== undefined ? parseDuration(t) : parseDuration(cfg(d, "limits.max_duration"));
  const tokens = k !== undefined ? parseTokens(k) : parseTokens(cfg(d, "limits.max_tokens"));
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

  const files = transcriptFiles(d, meta, started);
  const allEvents = [];
  const winEvents = [];
  const byModel = {};
  const total = {};
  const windowAcc = {};
  const main = {};
  const subagents = [];
  for (const { file, kind, info } of files) {
    const { events, msgs } = scan(file, started, until);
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
    for (const { model, usage, ts } of msgs.values()) {
      const row = usageRow(usage);
      add((byModel[model] ??= {}), row);
      add(total, row);
      add(acc, row);
      perModel[model] = (perModel[model] || 0) + row.tokens;
      if (ts >= since.getTime()) add(windowAcc, row);
    }
    if (kind === "main") add(main, acc);
    else if (msgs.size) {
      const top = Object.entries(perModel).sort((a, b) => b[1] - a[1])[0];
      subagents.push({
        id: info.id || "", description: info.description || "", type: info.type || "",
        model: top ? top[0] : "?",
        tokens: acc.tokens || 0, cache_read: acc.cache_read || 0,
        duration_s: events.length > 1 ? (hi - lo) / 1000 : 0,
      });
    }
  }

  const hasData = Object.keys(total).length > 0;
  const wall = (end - started) / 1000;
  const result = {
    source: hasData ? "transcripts" : "clock",
    started: isoLocal(started, "minutes"),
    budget_since: since.getTime() !== started.getTime() ? isoLocal(since, "minutes") : null,
    wall_s: wall,
    active_s: hasData ? activeSeconds(allEvents) : wall,
    tokens: hasData ? total.tokens : null,
    cache_read: hasData ? total.cache_read : null,
    main_tokens: hasData ? main.tokens || 0 : null,
    by_model: byModel,
    subagents: subagents.sort((a, b) => b.tokens - a.tokens),
    sessions: meta.sessions.length
      ? meta.sessions.map((s) => s.id ?? null)
      : [...new Set(files.filter((f) => f.kind === "main").map((f) => path.basename(f.file, ".jsonl")))].sort(),
    window: {
      active_s: hasData ? activeSeconds(winEvents) : (end - since) / 1000,
      tokens: hasData ? windowAcc.tokens || 0 : null,
    },
    phase: state.phase || "?",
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
 * Register the session, snapshot the phase, mark the end of a finished run, log phase changes
 * and budget alerts in LOG.md. Returns measure().
 */
export function checkpoint(d, sid = null, transcriptPath = null) {
  const meta = loadMeta(d);
  let changed = registerSession(meta, sid, transcriptPath);
  const final = isFinal(readState(d));
  if (final && !meta.ended) {
    meta.ended = isoLocal();
    changed = true;
  } else if (!final && "ended" in meta) { // resumed
    if (meta.ended) changed = true;
    delete meta.ended;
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
    if (w.tokens === null) parts.push(`tokens n/a/${fmtTok(lim.tokens)} (no transcripts — token limit not enforceable)`);
    else parts.push(`tokens ${fmtTok(w.tokens)}/${fmtTok(lim.tokens)} (${pct(b.tokens_frac)})`);
  } else {
    parts.push(`tokens ${fmtTok(w.tokens)} (no token limit)`);
  }
  return parts.join(" · ");
}

export function advice(status) {
  return {
    WARN: "Wrap up: finish the current task, start no new milestone, verify what exists and write the report.",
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
    : "n/a (no transcripts in this environment)";
  out.push(`- **Active time:** ${fmtDur(r.active_s)} (wall clock ${fmtDur(r.wall_s)} since start)`);
  out.push(`- **Tokens:** ${tok}`);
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
  out.push(`- **Source:** ${r.source === "transcripts" ? `Claude Code transcripts, ${r.sessions.length} session(s)` : "wall clock only"}`);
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

export function human(r) {
  const lines = [`usage: ${totalsLine(r)} (wall clock ${fmtDur(r.wall_s)} since ${r.started})`];
  if (r.tokens !== null) lines.push(`  cache reads (not counted): ${fmtTok(r.cache_read)} · sessions: ${r.sessions.length}`);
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

function main(argv) {
  let sid = null;
  const i = argv.indexOf("--session");
  if (i >= 0) {
    sid = argv[i + 1] || null;
    argv = [...argv.slice(0, i), ...argv.slice(i + 2)];
  }
  const args = argv.filter((a) => !a.startsWith("--"));
  const base = args[0] || process.cwd();
  const d = findStateDir(base);
  if (!d) {
    console.log(`no long-run state (.longrun/STATE.md) in ${resolvePath(base)} or above`);
    return 1;
  }
  const json = argv.includes("--json");
  const r = json ? measure(d) : checkpoint(d, sid);
  if (json) console.log(JSON.stringify(r, null, 2));
  else if (argv.includes("--check")) console.log(checkLine(r));
  else if (argv.includes("--markdown")) console.log(markdown(r));
  else if (argv.includes("--oneline")) console.log(oneline(r));
  else console.log(human(r));
  return 0;
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
