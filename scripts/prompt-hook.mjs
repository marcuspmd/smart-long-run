#!/usr/bin/env node
/**
 * UserPromptSubmit hook (Claude Code): a message that arrives after a run has ended is linked back to it.
 *
 * In the gia run (billing-e2e-real) the run ended PARTIAL; the user cleared the session and asked, in a new
 * one, to "run every test and check it against the plans". That session read .longrun/ but never attached:
 * it fixed a bug in src/, changed .env and the docs, and fixed the very criterion that kept the run PARTIAL,
 * and none of it reached LOG.md, the verification or REPORT.md. The report still says PARTIAL.
 *
 * On the first prompt of a session (and again whenever the run's STATE.md changes) it adds context when:
 *   - the session is attached to a run with a final status (DONE | PARTIAL | BLOCKED): treat the message
 *     as a follow-up of that run (references/follow-up.md) unless it is unrelated;
 *   - the session is not attached to any run and the project's most recent run ended with a final status
 *     less than `limits.followup_window` ago (default 24h): say which run it was and how to reopen it.
 * For a run IN_PROGRESS in this session it adds context only when `/model`, `/effort` or `/fast` was used after
 * the run started (read from the transcript, once per change): each rebuilds the prompt cache, so the next
 * request writes the whole context again (docs/specs/token-economy.md). Nothing else for a run IN_PROGRESS
 * (the stop hook holds it), PAUSED or WAITING_USER, or for a subagent. Anything unexpected adds nothing: a
 * broken hook must never block the prompt.
 *
 * `/smart-long-run dashboard` / `/long-run-dashboard` alone on the line: opens the dashboard (open-dashboard.mjs) and
 * blocks the prompt, so it never reaches the model (DASHBOARD_RE). `/smart-long-run footprint` / `/long-run-footprint`:
 * the same, with footprint.mjs's report (what every request carries, how to turn off what the project does not use).
 *
 * Usage (installed by install-hook.sh):  node prompt-hook.mjs --env claude-code  < payload
 * Node.js 18+, built-in modules only.
 */
import fs from "node:fs";
import path from "node:path";
import { get as cfgGet } from "./config_get.mjs";
import { isFile, isMain, readText, SCRIPTS_DIR } from "./lib.mjs";
import { parseDone, parseState, runStatus } from "./state.mjs";
import { findAllStateDirs, runOfSession } from "./statedir.mjs";
import { normalize } from "./stop-hook.mjs";
import { openDashboard } from "./open-dashboard.mjs";

export const FINAL = new Set(["DONE", "PARTIAL", "BLOCKED"]);
const SEEN = ".followup_seen.json";
const DEFAULT_WINDOW_H = 24;

/** "24h", "90m", "2d", a number of hours → milliseconds; null for "none"/0 (never offer). */
export function windowMs(v) {
  const s = String(v ?? DEFAULT_WINDOW_H).trim().toLowerCase();
  if (["none", "off", "0", "false"].includes(s)) return null;
  const m = s.match(/^(\d+(?:\.\d+)?)\s*(m|min|h|d)?$/);
  if (!m) return DEFAULT_WINDOW_H * 3600_000;
  const n = parseFloat(m[1]);
  return n * { m: 60_000, min: 60_000, h: 3600_000, d: 86_400_000 }[m[2] || "h"];
}

const mtime = (d) => {
  try {
    return fs.statSync(path.join(d, "STATE.md")).mtimeMs;
  } catch {
    return 0;
  }
};

function seenBefore(d, sessionId, stamp) {
  const f = path.join(d, SEEN);
  let o = {};
  try {
    o = isFile(f) ? JSON.parse(readText(f)) || {} : {};
  } catch {
    o = {};
  }
  if (o[sessionId] === stamp) return true;
  o[sessionId] = stamp;
  const keep = Object.entries(o).slice(-20); // a handful of sessions is all that matters
  try {
    fs.writeFileSync(f, JSON.stringify(Object.fromEntries(keep)));
  } catch {
    /* read-only state dir: say it every time rather than never */
  }
  return false;
}

/** One line on where the run stands: status, criteria passed, what is still open. */
function standing(d) {
  const st = parseState(d);
  const crits = parseDone(d);
  const passed = crits.filter((c) => c.status === "passed").length;
  const open = crits.filter((c) => c.status !== "passed").map((c) => `${c.id} ${c.status}`);
  return { status: runStatus(st), updated: st.updated || "?", line: `${passed}/${crits.length} criteria passed` +
    (open.length ? `; not passed: ${open.slice(0, 6).join(", ")}` : "") };
}

/** STATE.md date ('2026-11-15 14:32', local time) → ms; null when unreadable. */
function localMs(s) {
  const m = String(s || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/);
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)).getTime() : null;
}

const STDOUT_RE = /<local-command-stdout>(Set model to `([^`]+)`|Set effort level to (\w+))/;
const FAST_RE = /<command-name>\/fast<\/command-name>/;

/** `/model`, `/effort` and `/fast` written to a Claude Code transcript after `sinceMs`: [{ts, kind, value}]. */
export function settingChanges(file, sinceMs) {
  let text;
  try {
    text = readText(file);
  } catch {
    return [];
  }
  const out = [];
  for (const line of text.split("\n")) {
    if (!line.includes("local-command-stdout") && !line.includes("/fast</command-name>")) continue;
    const m = line.match(STDOUT_RE);
    const fast = !m && FAST_RE.test(line);
    if (!m && !fast) continue;
    let ts;
    try {
      ts = Date.parse(JSON.parse(line).timestamp);
    } catch {
      continue;
    }
    if (Number.isNaN(ts) || (sinceMs && ts < sinceMs)) continue;
    out.push(fast ? { ts, kind: "fast", value: "toggled" } : m[2] ? { ts, kind: "model", value: m[2] } : { ts, kind: "effort", value: m[3] });
  }
  return out;
}

/** The context of the last request in the transcript (what the next one writes again on a cold cache). */
function lastContext(file) {
  try {
    const lines = readText(file).split("\n").filter((l) => l.includes('"cache_read_input_tokens"')).slice(-1);
    const u = lines.length ? JSON.parse(lines[0]).message.usage : null;
    return u ? (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) : 0;
  } catch {
    return 0;
  }
}

const kTok = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : `${Math.round(n / 1000)}k`);

/** A run IN_PROGRESS whose session changed model, effort or fast mode since it started: the note, once per change. */
function cacheNote(d, sessionId, transcript) {
  if (!transcript) return null;
  const started = localMs(parseState(d).started);
  const changes = settingChanges(transcript, started);
  if (!changes.length) return null;
  const stamp = `cache:${changes.at(-1).ts}`;
  if (seenBefore(d, `${sessionId}#cache`, stamp)) return null;
  const hhmm = (t) => new Date(t).toTimeString().slice(0, 5);
  const what = changes.map((c) => (c.kind === "fast" ? `fast mode toggled at ${hhmm(c.ts)}` : `${c.kind} → ${c.value} at ${hhmm(c.ts)}`)).join("; ");
  const ctx = lastContext(transcript);
  return `smart-long-run: during the run "${path.basename(d)}" this session changed ${what}. Each model has its own prompt ` +
    `cache, and turning fast mode on uses a separate one: the next request writes the whole context again` +
    `${ctx ? ` (~${kTok(ctx)} tokens)` : ""} at 1.25–2× the input price instead of reading it at 0.025–0.1×. An effort change keeps ` +
    `the cache only on the 5.5 models and Fable 5.1+ with an API key or subscription. If the change was not meant for ` +
    `the rest of the run, tell the user in one line and suggest switching back before the next request; for cheaper ` +
    `work inside the run, spawn a subagent with its model instead. Rules: ` +
    `${path.join(path.dirname(SCRIPTS_DIR), "references", "token-economy.md")}.`;
}

/** The context to add before this prompt, or null. */
export function decide(payload, environ = process.env, envFlag = null) {
  const n = normalize(payload, envFlag, environ);
  if (payload?.agent_id || !n.sessionId) return null; // subagents and unknown sessions: nothing
  const dirs = findAllStateDirs(n.base);
  if (!dirs.length) return null;
  const guide = path.join(path.dirname(SCRIPTS_DIR), "references", "follow-up.md");
  const sessionScript = path.join(SCRIPTS_DIR, "session.mjs");

  const mine = runOfSession(dirs, n.sessionId);
  if (mine) {
    const s = standing(mine);
    if (s.status === "IN_PROGRESS") return cacheNote(mine, n.sessionId, n.transcript || payload?.transcript_path || null);
    if (!FINAL.has(s.status) || seenBefore(mine, n.sessionId, mtime(mine))) return null;
    const name = path.basename(mine);
    return `smart-long-run: this session's run "${name}" ended ${s.status} (${s.line}). If this message asks for more ` +
      `work on what the run delivered — more tests, a fix, a check, docs, evidence — it is a follow-up of the run: ` +
      `follow ${guide} (request verbatim in REQUEST.md "## Addendum", new criteria, status IN_PROGRESS, verify, ` +
      `report.mjs) so the work reaches LOG.md, the verification and REPORT.md. If it is unrelated, ignore this note.`;
  }

  const win = windowMs(cfgGet("limits.followup_window", n.base, null));
  if (win === null) return null;
  const now = Date.now();
  // the most recent run that ended inside the window (a run in progress belongs to its own session)
  const recent = dirs.filter((d) => now - mtime(d) < win && FINAL.has(runStatus(parseState(d))))
    .sort((a, b) => mtime(b) - mtime(a))[0];
  if (!recent) return null;
  const s = standing(recent);
  if (seenBefore(recent, n.sessionId, mtime(recent))) return null;
  const name = path.basename(recent);
  const ago = Math.max(1, Math.round((now - mtime(recent)) / 60_000));
  return `smart-long-run: the run "${name}" in this project ended ${s.status} ${ago < 120 ? `${ago} min` : `${Math.round(ago / 60)} h`} ago ` +
    `(${s.line}); its files are in ${recent}. If this message continues that work, reopen the run before doing ` +
    `anything: \`node ${sessionScript} attach ${recent}\`, then follow ${guide}. Work done outside the run never ` +
    `reaches its log, its verification or its report. If the message is about something else, ignore this note.`;
}

/**
 * `/smart-long-run dashboard`, `/long-run dashboard` or `/long-run-dashboard`, alone on the line: open the
 * dashboard here and block the prompt — the model never sees it, so it costs nothing and does not interrupt
 * or redirect the run in progress. Anything else after "dashboard" is a real request and goes through.
 */
export const DASHBOARD_RE = /^\s*\/(?:(?:smart-long-run|long-run)\s+dashboard|long-run-dashboard)\s*$/i;

/** `/smart-long-run footprint` (or `/long-run-footprint`): the context-footprint report, also without a model call. */
export const FOOTPRINT_RE = /^\s*\/(?:(?:smart-long-run|long-run)\s+footprint|long-run-footprint)\s*$/i;

export async function footprintReply(payload, environ = process.env, envFlag = null, report = null) {
  if (payload?.agent_id || !FOOTPRINT_RE.test(String(payload?.prompt ?? ""))) return null;
  const n = normalize(payload, envFlag, environ);
  const root = n.base || process.cwd();
  let text;
  try {
    if (report) text = await report(root);
    else {
      const fp = await import("./footprint.mjs");
      const lang = /^pt/i.test(String(cfgGet("language", root, null) || environ.LANG || "")) ? "pt" : "en";
      text = fp.render(fp.inventories(fp.projectRootOf(root)), fp.projectRootOf(root), lang);
    }
  } catch (e) {
    text = `smart-long-run footprint: ${e?.message || e}`;
  }
  return { decision: "block", reason: text };
}

export async function dashboardReply(payload, environ = process.env, envFlag = null, open = openDashboard) {
  if (payload?.agent_id || !DASHBOARD_RE.test(String(payload?.prompt ?? ""))) return null;
  const n = normalize(payload, envFlag, environ);
  const r = await open(n.base || process.cwd());
  // shown to the user only; "block" erases the prompt, so the conversation never sees it
  const reason = r.url
    ? `smart-long-run: dashboard ${r.started ? "aberto" : "já estava rodando — aberto no navegador"} · ${r.url}`
    : `smart-long-run: não consegui abrir o dashboard — ${r.error}`;
  return { decision: "block", reason };
}

export async function main(argv = process.argv.slice(2)) {
  const i = argv.indexOf("--env");
  const envFlag = i >= 0 && argv[i + 1] === "claude-code" ? "claude-code" : null;
  let payload = {};
  try {
    payload = JSON.parse(fs.readFileSync(0, "utf8")) || {};
  } catch {
    payload = {};
  }
  try {
    const block = (await dashboardReply(payload, process.env, envFlag)) || (await footprintReply(payload, process.env, envFlag));
    if (block) {
      console.log(JSON.stringify(block));
      return 0;
    }
  } catch {
    /* fall through: a broken hook must never block the prompt */
  }
  let ctx = null;
  try {
    ctx = decide(payload, process.env, envFlag);
  } catch {
    ctx = null;
  }
  if (ctx) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: ctx } }));
  return 0;
}

if (isMain(import.meta.url)) main().then((c) => (process.exitCode = c));
