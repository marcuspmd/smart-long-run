#!/usr/bin/env node
/**
 * Stop hook for smart-long-run: keeps the agent on its run until the run has a final status.
 * One script, four agents — it reads the hook payload from stdin and answers in the agent's format:
 *
 *   agent         event        payload                                       "keep going"
 *   Claude Code   Stop         session_id, transcript_path, cwd              {"decision":"block","reason":…}
 *   Gemini CLI    AfterAgent   session_id, transcript_path, cwd              {"decision":"deny","reason":…}
 *   Antigravity   Stop         conversationId, transcriptPath, workspacePaths,
 *                              terminationReason, fullyIdle                   {"decision":"continue","reason":…}
 *   Codex         Stop         session_id, transcript_path, cwd, turn_id     {"decision":"block","reason":…}
 *
 * Usage (installed by install-hook.sh):  node stop-hook.mjs --env claude-code | gemini-cli | antigravity | codex
 * Without --env the agent is recognised from the payload.
 *
 * It only acts on the run the stopping session is attached to (session.mjs). Any other session in
 * the project — unrelated work, another run, a run somebody abandoned — is let go untouched and is
 * never added to a run's usage.
 *
 * For the owning session:
 *   final status (PARTIAL, BLOCKED, PAUSED, WAITING_USER)      → stop
 *   DONE with open criteria or blocking integrity findings     → keep going (at most twice), saying what is missing;
 *                                                                the third time it sets PARTIAL (stop_reason done_refused)
 *   budget exceeded                                            → keep going (at most twice) to pause the run cleanly,
 *                                                                then sets PAUSED itself (checked before the limits)
 *   open criteria                                              → keep going; after limits.max_hook_continues
 *                                                                continuations without progress (30) or
 *                                                                limits.max_hook_continues_total in all (200) it asks
 *                                                                twice for BLOCKED + report, then sets BLOCKED itself
 *   every criterion [x] but status still IN_PROGRESS            → keep going (at most twice): integrity check,
 *                                                                verify.mjs, REPORT.md, final status
 * A continuation of a run IN_PROGRESS also carries the user's undelivered dashboard notes (inbox.mjs); notes never
 * make it continue on their own — a note left pending arrives at the next step or when the run continues.
 * Env overrides: LONGRUN_MAX_CONTINUES, LONGRUN_MAX_CONTINUES_TOTAL.
 * Node.js 18+, built-in modules only.
 */
import { liveProcs } from "./procs.mjs";
import { parseDone } from "./state.mjs";
import fs from "node:fs";
import path from "node:path";
import { get as cfgGet, projectRoot } from "./config_get.mjs";
import * as guard from "./guard.mjs";
import { SCRIPTS_DIR, isFile, isMain, readText } from "./lib.mjs";
import { addSession, bindFromTranscript, loadMeta, saveMeta } from "./session.mjs";
import { findAllStateDirs, runOfSession } from "./statedir.mjs";
import { summarize } from "./summary.mjs";
import { openRound } from "./verify.mjs";
import * as usage from "./usage.mjs";
import { deliver as deliverNotes } from "./inbox.mjs";
import { closingGaps, progressLine, setStateSections } from "./plan.mjs";
import { appendEntry } from "./log.mjs";
import { build as buildReport, isTemplate, refresh } from "./report.mjs";
import { planWarnings, waves } from "./waves.mjs";

const STOP_OK = new Set(["PARTIAL", "BLOCKED", "PAUSED", "WAITING_USER"]);
const NUDGES = 2; // forced continuations spent on one closing instruction (pause, finish the report, fix DONE)
const COUNTER = ".hook_count";
const KEEP_WORD = { "claude-code": "block", "gemini-cli": "deny", antigravity: "continue", codex: "block" };
// Antigravity: only a normal end of turn is ours to prolong — never an error, a cancel or a platform limit
const ANTIGRAVITY_NORMAL_END = new Set(["NO_TOOL_CALL", "TERMINAL_STEP_TYPE"]);

/** Hook payload → { env, sessionId, provider, transcript, base, pass } in one shape. */
export function normalize(payload, envFlag = null, environ = process.env) {
  const p = payload && typeof payload === "object" ? payload : {};
  const env = envFlag || (("conversationId" in p || "hookEventName" in p) ? "antigravity"
    : p.hook_event_name === "AfterAgent" ? "gemini-cli"
    : "turn_id" in p ? "codex" : "claude-code"); // Codex's Stop payload is Claude Code's plus turn_id and model
  if (env === "antigravity") {
    const reason = String(p.terminationReason || "NO_TOOL_CALL");
    return { env, provider: "antigravity", sessionId: p.conversationId || null, transcript: p.transcriptPath || null,
      base: (Array.isArray(p.workspacePaths) && p.workspacePaths[0]) || p.cwd || process.cwd(),
      // background work still running: the agent is woken when it ends, nothing to force now
      pass: !ANTIGRAVITY_NORMAL_END.has(reason) || p.fullyIdle === false };
  }
  if (env === "gemini-cli") {
    return { env, provider: "gemini", sessionId: p.session_id || environ.GEMINI_SESSION_ID || null,
      transcript: p.transcript_path || null, base: environ.GEMINI_PROJECT_DIR || p.cwd || process.cwd(), pass: false };
  }
  if (env === "codex") {
    return { env, provider: "codex", sessionId: p.session_id || environ.CODEX_THREAD_ID || null,
      transcript: p.transcript_path || null, base: p.cwd || process.cwd(), pass: false };
  }
  return { env: "claude-code", provider: "claude", sessionId: p.session_id || null, transcript: p.transcript_path || null,
    base: environ.CLAUDE_PROJECT_DIR || p.cwd || process.cwd(), pass: false };
}

const STALE_AGENT_MS = 60 * 60 * 1000; // a background agent silent this long is not worth idling for

/**
 * Background subagents launched in this Claude Code session that have not reported back yet.
 * Ending the turn is right while they run: the harness wakes the agent with their notification,
 * while a forced continuation only makes it poll (the web-admin run lost ~6 min that way).
 */
export function runningBackgroundAgents(transcript, now = Date.now()) {
  if (!transcript || !isFile(transcript)) return [];
  let text = "";
  try {
    text = readText(transcript);
  } catch {
    return [];
  }
  const launched = new Map();
  const finished = new Set();
  for (const line of text.split("\n")) {
    if (line.includes("Async agent launched successfully")) {
      const id = line.match(/agentId: ([A-Za-z0-9_-]+)/)?.[1];
      const ts = Date.parse(line.match(/"timestamp":"([^"]+)"/)?.[1] || "") || now;
      if (id && !launched.has(id)) launched.set(id, ts);
    }
    if (line.includes("task-notification")) for (const m of line.matchAll(/<task-id>([A-Za-z0-9_-]+)<\/task-id>/g)) finished.add(m[1]);
  }
  const subDir = path.join(transcript.replace(/\.jsonl$/, ""), "subagents");
  const done = (id) => {
    if (finished.has(id)) return true;
    try {
      return JSON.parse(readText(path.join(subDir, `agent-${id}.meta.json`))).finished === true;
    } catch {
      return false;
    }
  };
  return [...launched].filter(([id, ts]) => now - ts < STALE_AGENT_MS && !done(id)).map(([id]) => id);
}

/** What to print: nothing / {} lets the agent stop; a decision keeps it going. */
export function answer(env, reason = null) {
  if (reason) return JSON.stringify({ decision: KEEP_WORD[env] || "block", reason });
  return env === "claude-code" ? "" : "{}"; // Gemini CLI, Antigravity and Codex parse stdout as a JSON object
}

/** The run this session owns, binding it first when its transcript shows a pending attach token. */
export function ownedRun(base, session) {
  const dirs = findAllStateDirs(base);
  if (!session.id || !dirs.length) return null;
  const mine = runOfSession(dirs, session.id);
  if (mine) return mine;
  for (const d of dirs) {
    const meta = loadMeta(d);
    if (bindFromTranscript(meta, session)) {
      saveMeta(d, meta);
      return d;
    }
  }
  return null;
}

function readCounter(f) {
  if (!isFile(f)) return {};
  try {
    const o = JSON.parse(readText(f));
    return o && typeof o === "object" ? o : {};
  } catch {
    return {};
  }
}

const intOr = (v, dflt) => {
  const n = parseInt(v, 10);
  return Number.isNaN(n) ? dflt : n;
};

/** Closing nudges end with this: after a bounce, the agent's last message is often a reply to the hook ("fixed what the
 *  hook pointed out; the summary above still holds") — and the last message is all a headless caller or a returning user reads. */
export const LAST_MESSAGE =
  " Your final message is the one the user reads: write it for them, not as a reply to this hook — status, what was done, " +
  "every assumption you made without asking, what is open and how to run it. Never \"see above\".";

/**
 * A run with a final status: rebuild the parts of REPORT.md that come from the records (status line, criteria,
 * rounds, integrity, usage), keeping what the agent wrote. all-tests-green closed on a report edited by hand
 * that still said "0/19 criteria passed", every criterion ⏳, no verification round and 40 min less usage.
 */
export function refreshReport(d) {
  const f = path.join(d, "REPORT.md");
  try {
    if (!isFile(f)) return false;
    const cur = readText(f);
    if (isTemplate(cur)) return false;
    const next = refresh(d, cur);
    if (next === cur) return false;
    fs.writeFileSync(f, next, "utf8");
    return true;
  } catch {
    return false; // the report is additive: never break the hook
  }
}

/**
 * A DONE refused twice (criteria not passed or blocking integrity findings): STATE.md becomes PARTIAL with
 * stop_reason done_refused, LOG.md says why and REPORT.md is rebuilt — the report never says DONE for it.
 * Gaps that are only about closing (no "What was done", a report placeholder) do not demote: the work stands.
 */
export function demoteDone(d, why) {
  closeRun(d, "PARTIAL", "done_refused", why);
}

/**
 * The hook ends the run itself after it asked twice: a status the run can be left in (PARTIAL, PAUSED, BLOCKED), the
 * stop_reason, why in LOG.md, and REPORT.md rebuilt (written from the records when there is none yet).
 */
export function closeRun(d, status, reason, why) {
  setStateSections(d, {}, { status, stop_reason: reason });
  appendEntry(d, reason === "done_refused" ? "DONE refused — status set to PARTIAL by the stop hook" : `${status} set by the stop hook (${reason})`, `- why: ${why}`);
  try {
    const f = path.join(d, "REPORT.md");
    if (!isFile(f) || isTemplate(readText(f))) fs.writeFileSync(f, buildReport(d) + "\n", "utf8");
    else refreshReport(d);
  } catch {
    /* the report is additive: never break the hook */
  }
}

/**
 * While the run waits for the user: the open criteria ([ ] or [!]) that do not depend, through `after:`, on a criterion
 * waiting for the user's decision ([?]). [] when nothing waits on a [?] (WAITING_USER for another reason). "Nothing
 * broken" checks of the whole are left out: they judge the end state.
 */
export function workableWhileWaiting(d) {
  const crits = parseDone(d);
  const disputed = new Set(crits.filter((c) => c.status === "disputed").map((c) => c.id));
  if (!disputed.size) return [];
  const byId = new Map(crits.map((c) => [c.id, c]));
  const blocked = (c, seen = new Set()) => (c.after || []).some((id) => {
    if (disputed.has(id)) return true;
    if (seen.has(id)) return false;
    seen.add(id);
    const dep = byId.get(id);
    return dep ? blocked(dep, seen) : false;
  });
  return crits.filter((c) => (c.status === "pending" || c.status === "failed") && !/nothing broken|nada quebrado/i.test(c.section || "") && !blocked(c))
    .map((c) => c.id);
}

/** The reason to keep going, or null to let the agent stop. Updates the run's counter file. */
/** A verification round is open (`scope` wrote verification/pending.json): the verifier is working, not the main session. */
function roundOpen(d) {
  return !!openRound(d); // early rounds and rounds older than 3h do not count (crashed/forgotten verifier)
}

/**
 * The main session has nothing to do but wait: every in-progress step is a subagent's and none is ready, or all
 * steps are done and a verification round is open. Returns the line to print, or null when main has work.
 */
export function idleWaiting(d, plan) {
  if (!plan?.exists || !plan.total || (plan.ready || []).length) return null;
  const active = plan.activeTasks || [];
  if (active.length) {
    if (!active.every((t) => /subagent/i.test(t.by || ""))) return null;
    return `smart-long-run: waiting on subagents (${active.map((t) => t.id).join(", ")}) — the turn may end; you will be woken when they finish`;
  }
  if (plan.done === plan.total && roundOpen(d)) return "smart-long-run: a verification round is open — the turn may end; you will be woken when the verifier finishes";
  return null;
}

export function decide(d, session, base, { background = 0, onIdle = null } = {}) {
  const meta = loadMeta(d);
  if (addSession(meta, session)) saveMeta(d, meta); // remember where this session's transcript is
  try {
    guard.autoSeal(d);
  } catch {
    /* integrity checks are additive */
  }
  let u = null;
  try {
    u = usage.checkpoint(d, null, null, { turnEnd: true });
  } catch {
    u = null; // usage accounting never breaks the hook
  }
  const s = summarize(d, u);
  if (s.status === "DONE" || STOP_OK.has(s.status)) refreshReport(d);
  const counter = path.join(d, COUNTER);
  if (s.status !== "WAITING_USER" && (s.status === "DONE" || STOP_OK.has(s.status))) {
    let live = [];
    try {
      live = liveProcs(d);
    } catch {
      live = []; // never trap the agent on a broken check
    }
    if (live.length) {
      const pdata = readCounter(counter);
      pdata.procs_blocks = intOr(pdata.procs_blocks, 0) + 1;
      fs.writeFileSync(counter, JSON.stringify(pdata));
      if (pdata.procs_blocks > NUDGES) return null; // said enough: the report still lists the processes
      return `smart-long-run: ${path.basename(d)}/STATE.md is ${s.status} but background processes of this run are still alive: ` +
        `${live.map((p) => `${p.name} (pid ${p.pid}: ${p.cmd})`).join("; ")}. Stop them: ` +
        `node ${path.join(SCRIPTS_DIR, "procs.mjs")} ${d} stop --all — then finish.` + LAST_MESSAGE;
    }
  }
  // an irreversible step waits for the user, but the rest of the run need not: finish what does not depend on it first
  let workable = [];
  if (s.status === "WAITING_USER") {
    workable = workableWhileWaiting(d);
    if (workable.length) {
      const wdata = readCounter(counter);
      wdata.waiting_blocks = intOr(wdata.waiting_blocks, 0) + 1;
      fs.writeFileSync(counter, JSON.stringify(wdata));
      if (wdata.waiting_blocks <= NUDGES) {
        return `smart-long-run: ${path.basename(d)}/STATE.md is WAITING_USER, but ${workable.slice(0, 10).join(", ")} do not depend on the ` +
          "criteria waiting for the user ([?]). Set status: IN_PROGRESS, finish them, then set WAITING_USER again with the decision " +
          "prepared and the report written." + LAST_MESSAGE;
      }
    }
  }
  if (STOP_OK.has(s.status) || s.total === 0) {
    if (!workable.length) fs.rmSync(counter, { force: true }); // told twice already: do not start over at the next stop
    return null;
  }
  const name = path.basename(d);
  const openN = s.criteria.pending + s.criteria.failed;
  const disputedN = s.criteria.disputed || 0; // [?]: waits for the user's decision — never DONE
  const findings = s.integrity?.sealed ? s.integrity.violations.filter((v) => v.blocking) : [];
  const data = readCounter(counter);
  const save = () => fs.writeFileSync(counter, JSON.stringify(data));
  const nudge = (key) => {
    data[key] = intOr(data[key], 0) + 1;
    save();
    return data[key] <= NUDGES;
  };

  let gaps = [];
  if (s.status === "DONE" || openN === 0) {
    try {
      gaps = closingGaps(d, { u, provider: session.provider });
    } catch {
      gaps = []; // never trap the agent on a broken check
    }
  }
  if (s.status === "DONE") {
    if (!openN && !disputedN && !findings.length && !gaps.length) {
      fs.rmSync(counter, { force: true });
      return null;
    }
    const why = [];
    if (openN) why.push(`${openN} criteria are not passed (${s.open.slice(0, 10).map((x) => x.id).join(", ")})`);
    if (disputedN) why.push(`${disputedN} criteria wait for the user's decision ([?]) — the run ends PARTIAL with them listed first`);
    if (findings.length) why.push(`integrity findings: ${findings.slice(0, 8).map((v) => `${v.id} (${v.detail})`).join("; ")}`);
    if (gaps.length) why.push(`the run is not closed: ${gaps.join("; ")}`);
    if (!nudge("done_blocks")) { // said twice: a refused DONE never stands — the hook sets the honest status itself
      if (openN || disputedN || findings.length) {
        demoteDone(d, why.join(" and "));
        fs.rmSync(counter, { force: true });
      }
      return null;
    }
    return `smart-long-run: ${name}/STATE.md says DONE but ${why.join(" and ")}. DONE needs every criterion [x] and a clean ` +
      `\`node ${path.join(SCRIPTS_DIR, "guard.mjs")} check\`. Either fix it (run \`node ${path.join(SCRIPTS_DIR, "verify.mjs")}\` for ` +
      `unverified criteria; undo or \`guard.mjs ack\` test changes with a reason) or set the honest status — PARTIAL or BLOCKED — ` +
      `and say why in REPORT.md.` + LAST_MESSAGE;
  }

  // IN_PROGRESS (or anything that is not a final status)
  // subagents of this session still running and nothing else ready to start: their completion wakes the agent
  if (background && !(s.plan?.ready || []).some((t) => t.status === "pending")) return null;
  // the subagent steps running already fill limits.max_parallel_agents: starting more now would exceed it, so the
  // main session only waits (like "waiting on subagents")
  const capN = parseInt(cfgGet("limits.max_parallel_agents", projectRoot(d), null) ?? "", 10);
  const running = (s.plan?.activeTasks || []).filter((t) => /subagent/i.test(t.by || ""));
  if (capN > 0 && running.length >= capN && running.length === (s.plan?.activeTasks || []).length) {
    if (onIdle) onIdle(`smart-long-run: waiting on subagents (${running.map((t) => t.id).join(", ")}) — limits.max_parallel_agents ${capN} reached, the turn may end; you will be woken when one finishes`);
    return null;
  }
  const idle = idleWaiting(d, s.plan);
  if (idle) {
    if (onIdle) onIdle(idle);
    return null;
  }
  const maxNoProgress = intOr(process.env.LONGRUN_MAX_CONTINUES ?? cfgGet("limits.max_hook_continues", base, null), 30);
  const maxTotal = intOr(process.env.LONGRUN_MAX_CONTINUES_TOTAL ?? cfgGet("limits.max_hook_continues_total", base, null), 200);
  const sig = `${s.status}|${s.phase}|${s.criteria.passed}|${s.plan_tasks_done}|${s.plan?.active ?? 0}`;
  if (data.sig !== sig) { // progress since the last forced continuation
    data.sig = sig;
    data.count = 0;
  }
  data.count = intOr(data.count, 0) + 1;
  data.total = intOr(data.total, 0) + 1;
  save();

  if (maxNoProgress <= 0 || maxTotal <= 0) return null; // 0 = never force a continuation

  // the budget comes before the continuation limits: a run out of budget and stuck still pauses cleanly
  const budget = u?.budget?.status;
  if (budget === "EXCEEDED") {
    if (!nudge("budget_blocks")) { // told twice: the hook pauses the run itself, so it never ends IN_PROGRESS
      closeRun(d, "PAUSED", u.budget.reason || "budget", `budget exceeded (${usage.budgetLine(u)}) and the run was not paused after two instructions`);
      fs.rmSync(counter, { force: true });
      return null;
    }
    return `smart-long-run budget exceeded (${usage.budgetLine(u)}). Do not start new work. Pause the run now: ` +
      `in ${name}/STATE.md set status: PAUSED and stop_reason: ${u.budget.reason}, write a precise ` +
      `'Next step'; write REPORT.md with status PAUSED, what is done/open and the block from ` +
      `\`node ${path.join(SCRIPTS_DIR, "usage.mjs")} --markdown\`; then stop.` + LAST_MESSAGE;
  }

  // no progress after limits.max_hook_continues, or limits.max_hook_continues_total in all: the run ends BLOCKED with a
  // report, never silently IN_PROGRESS (0 = never force a continuation)
  const stalled = (maxNoProgress > 0 && data.count > maxNoProgress) ? "no_progress" : (maxTotal > 0 && data.total > maxTotal) ? "hook_limit" : null;
  if (stalled) {
    const what = stalled === "no_progress" ? `no progress in ${maxNoProgress} forced continuations` : `${maxTotal} forced continuations in all`;
    if (!nudge("stall_blocks")) {
      closeRun(d, "BLOCKED", stalled, what);
      fs.rmSync(counter, { force: true });
      return null;
    }
    return `smart-long-run: ${what} — stop here. In ${name}/STATE.md set status: BLOCKED and stop_reason: ${stalled}, write in ` +
      `'Next step' what blocks the run and what was tried, then write REPORT.md (\`node ${path.join(SCRIPTS_DIR, "report.mjs")}\`) with ` +
      `the blocker filled in.` + LAST_MESSAGE;
  }

  // only [?] criteria left: nothing more to do alone — the run ends PARTIAL, the [?] ones first in the report
  if (openN === 0 && disputedN) {
    if (!nudge("disputed_blocks")) {
      closeRun(d, "PARTIAL", "waiting_user_decision", `${disputedN} criteria wait for the user's decision ([?]) and nothing else is open`);
      fs.rmSync(counter, { force: true });
      return null;
    }
    return `smart-long-run: every criterion in ${name}/DONE.md is passed or waits for the user ([?]: ${disputedN}). Close the run: ` +
      "status: PARTIAL in STATE.md, REPORT.md with the [?] criteria first (what each needs from the user), then stop." + LAST_MESSAGE;
  }

  if (openN === 0) {
    if (!nudge("close_blocks")) return null;
    return `smart-long-run: every criterion in ${name}/DONE.md is marked passed but the run is still ${s.status}. Close it: ` +
      `run \`node ${path.join(SCRIPTS_DIR, "verify.mjs")}\` and \`node ${path.join(SCRIPTS_DIR, "guard.mjs")} check\`` +
      (findings.length ? ` (now: ${findings.slice(0, 6).map((v) => v.id).join(", ")})` : "") +
      `, do the independent verification if it has not run, write REPORT.md and set the final status in STATE.md.` +
      (gaps.length ? ` Still missing: ${gaps.join("; ")}.` : "") + LAST_MESSAGE;
  }

  let reason =
    `smart-long-run is not finished: status ${s.status}, phase ${s.phase}, ` +
    `${openN} open criteria (${s.open.slice(0, 10).map((x) => x.id).join(", ")}). Re-read ${name}/STATE.md and continue from 'Next step'. ` +
    `If you are truly blocked or need the user, set status to BLOCKED or WAITING_USER in ` +
    `STATE.md and write the report. (forced continuation ${data.count}/${maxNoProgress})`;
  const pl = progressLine(s.plan);
  if (pl) reason += ` Plan: ${pl}.`;
  if (budget === "WARN") reason += ` Budget almost used (${usage.budgetLine(u)}): ${usage.advice("WARN")}`;
  else if (["plan", "execution", "rework"].includes(s.phase)) {
    let w = null;
    try {
      w = waves(d);
    } catch {
      /* scheduling hints are optional */
    }
    const warns = w ? planWarnings(d, w) : [];
    if (warns.length) reason += ` Fix first: ${warns.join("; ")}.`;
    const plan = s.plan;
    // what can start now, in any stage: its dependencies are done and its files are free
    const idle = (plan?.ready || []).filter((t) => t.status === "pending");
    if (idle.length && (idle.length > 1 || plan.activeTasks.length)) {
      reason += ` Ready now (dependencies done, files free — do not wait for the rest of the stage): start ${idle.map((t) => t.id).join(" + ")} — ` +
        `one subagent each, all in this turn (\`node ${path.join(SCRIPTS_DIR, "plan.mjs")} start ${idle.map((t) => t.id).join(" ")} --by subagent\`), ` +
        "and record each one with `plan.mjs done <id> --summary \"what was built\"` when it returns.";
    } else if (plan?.exists && plan.total && plan.next.length && !plan.activeTasks.length) {
      reason += ` Next step: \`plan.mjs start ${plan.next[0].id}\`, then \`plan.mjs done ${plan.next[0].id} --summary "…"\` when it is built.`;
    } else if (w && w.batch.length > 1 && !plan?.total) {
      reason += ` Ready and independent now: ${w.batch.join(" + ")} — one subagent each, in parallel ` +
        `(\`node ${path.join(SCRIPTS_DIR, "waves.mjs")}\`).`;
    }
  }
  return reason;
}

function readStdin() {
  try {
    return fs.readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

export function main(argv = process.argv.slice(2)) {
  const i = argv.indexOf("--env");
  const envFlag = i >= 0 && KEEP_WORD[argv[i + 1]] ? argv[i + 1] : null;
  let payload = {};
  try {
    payload = JSON.parse(readStdin()) || {};
  } catch {
    payload = {};
  }
  const n = normalize(payload, envFlag);
  let reason = null;
  try {
    if (!n.pass) {
      const session = { id: n.sessionId, provider: n.provider, transcript: n.transcript };
      const d = ownedRun(n.base, session);
      const background = n.env === "claude-code" ? runningBackgroundAgents(n.transcript).length : 0;
      if (d) reason = decide(d, session, n.base, { background, onIdle: (m) => (n.env === "claude-code" ? console.log(m) : console.error(m)) });
      // the user's dashboard notes ride on a continuation the hook already decided — never a reason to continue by themselves
      if (d && reason) {
        try {
          const notes = deliverNotes(d, session.id, "hook");
          if (notes) reason += "\n\n" + notes;
        } catch {
          /* notes are additive: never break the hook */
        }
      }
    }
  } catch {
    reason = null; // a broken hook must never trap the agent
  }
  const out = answer(n.env, reason);
  if (out) console.log(out);
  return 0;
}

if (isMain(import.meta.url)) process.exitCode = main();
