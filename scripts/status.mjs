#!/usr/bin/env node
/**
 * Status of a smart-long-run task (.longrun/) and Stop hook for Claude Code.
 *
 * Usage:
 *   node status.mjs [dir]           human-readable summary
 *   node status.mjs [dir] --json    JSON summary
 *   node status.mjs --all [--json]  every run (concurrent and per-run folders)
 *   node status.mjs --hook          Claude Code Stop hook mode (reads hook JSON from stdin)
 *
 * In --hook mode the project dir comes from CLAUDE_PROJECT_DIR, the "cwd" field of
 * the hook payload, or the current directory, in that order.
 *
 * Config (.ai/long-run.yml, then ~/.ai/long-run.yml): state.dir, limits.max_hook_continues,
 * limits.max_failures_per_criterion, and the budget keys read by usage.mjs.
 * The hook also enforces the run's time/token budget (usage.mjs): over budget, it blocks once
 * more to make Claude pause the run cleanly (status PAUSED + report), then lets it stop.
 * Env overrides: LONGRUN_DIR, LONGRUN_MAX_CONTINUES.
 * Node.js 18+, built-in modules only. Accepts the older Portuguese keys as well.
 */
import fs from "node:fs";
import path from "node:path";
import { get as cfgGet, projectRoot, resolvePath } from "./config_get.mjs";
import { SCRIPTS_DIR, isFile, isMain, readText } from "./lib.mjs";
import { findAllStateDirs, findStateDir } from "./statedir.mjs";
import * as usage from "./usage.mjs";

const CRIT_RE = /^\s*-\s*\[(?<mark>[ xX!?])\]\s*(?<id>D\d+)\b(?<rest>.*)$/;
const FIELD_RE = /\s\|\s*(?:verify|verificar|attempts|tentativas)\s*:/i;
const ATTEMPTS_RE = /\|\s*(?:attempts|tentativas)\s*:\s*(\d+)\s*$/i;
const KV_RE = /^\s*([a-z_]+)\s*:\s*([^#\n]*?)\s*(?:#.*)?$/i;

// Portuguese aliases (state files written by earlier versions)
const KEY_ALIASES = { fase: "phase", rodada_verificacao: "verification_round", max_rodadas: "max_rounds",
  atualizado: "updated", motivo_parada: "stop_reason" };
const STATUS_ALIASES = { EM_ANDAMENTO: "IN_PROGRESS", AGUARDANDO_USUARIO: "WAITING_USER",
  PARCIAL: "PARTIAL", BLOQUEADO: "BLOCKED", PAUSADO: "PAUSED" };
const SECTION_ALIASES = { "em andamento": "in progress", "próximo passo": "next step", "proximo passo": "next step" };
const STOP_OK = new Set(["DONE", "PARTIAL", "BLOCKED", "PAUSED", "WAITING_USER"]);
const BUDGET_BLOCKS = 2; // forced continuations used to pause an over-budget run before letting it stop
const MARKS = { " ": "pending", x: "passed", "!": "failed", "?": "disputed" };

export function parseState(d) {
  const state = {};
  const sections = {};
  let section = null;
  const f = path.join(d, "STATE.md");
  if (!isFile(f)) return state;
  for (const line of readText(f).split(/\r?\n/)) {
    if (line.startsWith("## ")) {
      section = line.slice(3).trim().toLowerCase();
      section = SECTION_ALIASES[section] || section;
      sections[section] = [];
      continue;
    }
    if (section) {
      if (line.trim()) sections[section].push(line.trim());
      continue;
    }
    const m = line.match(KV_RE);
    if (m) {
      const k = m[1].toLowerCase();
      state[KEY_ALIASES[k] || k] = m[2].trim();
    }
  }
  state._sections = sections;
  return state;
}

export function parseDone(d) {
  const f = path.join(d, "DONE.md");
  const crits = [];
  if (!isFile(f)) return crits;
  const text = readText(f).replace(/<!--[\s\S]*?-->/g, ""); // ignore commented examples
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(CRIT_RE);
    if (!m) continue;
    const rest = m.groups.rest.trimEnd();
    const a = rest.match(ATTEMPTS_RE);
    const fm = FIELD_RE.exec(rest); // criterion text ends at " | verify:" — a "|" inside the text is fine
    crits.push({
      id: m.groups.id,
      status: MARKS[m.groups.mark.toLowerCase()],
      attempts: a ? parseInt(a[1], 10) : 0,
      provisional: /\((provisional|provisório|provisorio)\)/i.test(rest),
      text: (fm ? rest.slice(0, fm.index) : rest).replace(/^[ —-]+|[ —-]+$/g, ""),
    });
  }
  return crits;
}

function planDone(d) {
  const f = path.join(d, "PLAN.md");
  if (!isFile(f)) return 0;
  return (readText(f).match(/^\s*-\s*\[[xX]\]/gm) || []).length;
}

function measureUsage(d, checkpoint = false, sid = null, transcriptPath = null) {
  try {
    return checkpoint ? usage.checkpoint(d, sid, transcriptPath) : usage.measure(d);
  } catch {
    return null; // usage accounting is optional: never break status / the hook
  }
}

export function summarize(d, u = null) {
  const state = parseState(d);
  let stuckAt = parseInt(cfgGet("limits.max_failures_per_criterion", projectRoot(d), null) || 3, 10);
  if (Number.isNaN(stuckAt)) stuckAt = 3;
  const crits = parseDone(d);
  const counts = { pending: 0, passed: 0, failed: 0, disputed: 0 };
  for (const c of crits) counts[c.status] += 1;
  const status = String(state.status || "?").toUpperCase();
  const sec = state._sections || {};
  return {
    dir: d,
    run: state.run || "",
    phase: state.phase || "?",
    status: STATUS_ALIASES[status] || status,
    verification_round: state.verification_round || "?",
    max_rounds: state.max_rounds || "?",
    gate: state.gate || "?",
    criteria: counts,
    total: crits.length,
    open: crits.filter((c) => c.status === "pending" || c.status === "failed"),
    mode: state.mode || "?",
    stuck: crits.filter((c) => c.attempts >= stuckAt && c.status !== "passed"),
    stuck_at: stuckAt,
    provisional: crits.filter((c) => c.provisional).map((c) => c.id),
    plan_tasks_done: planDone(d),
    in_progress: (sec["in progress"] || []).join(" "),
    next_step: (sec["next step"] || []).join(" "),
    stop_reason: state.stop_reason || "",
    usage: u,
  };
}

function printHuman(s) {
  const c = s.criteria;
  console.log(`smart-long-run: ${s.dir}` + (s.run ? `  (run: ${s.run})` : ""));
  console.log(`  phase: ${s.phase}  |  status: ${s.status}  |  mode: ${s.mode}  |  gate: ${s.gate}  |  ` +
    `round ${s.verification_round}/${s.max_rounds}`);
  console.log(`  criteria: ${c.passed}/${s.total} passed, ${c.failed} failed, ${c.pending} pending, ${c.disputed} disputed`);
  for (const x of s.open) console.log(`    - ${x.id} [${x.status}, ${x.attempts} att.] ${x.text.slice(0, 90)}`);
  if (s.stuck.length) console.log(`  ⚠ ${s.stuck_at}+ failed attempts (change approach): ` + s.stuck.map((x) => x.id).join(", "));
  if (s.provisional.length) console.log("  provisional (no gate): " + s.provisional.join(", "));
  if (s.in_progress) console.log(`  in progress: ${s.in_progress.slice(0, 200)}`);
  if (s.next_step) console.log(`  next step: ${s.next_step.slice(0, 200)}`);
  if (s.status === "PAUSED" && !["", "none"].includes(s.stop_reason)) {
    console.log(`  paused: ${s.stop_reason} — resume with a new budget (see SKILL.md, phase 0)`);
  }
  if (s.usage) console.log(`  usage: ${usage.statusLine(s.usage)}`);
}

function readStdin() {
  try {
    return fs.readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

function hookMode() {
  let payload = {};
  try {
    payload = JSON.parse(readStdin()) || {};
  } catch {
    payload = {};
  }
  const base = process.env.CLAUDE_PROJECT_DIR || payload.cwd || process.cwd();
  const d = findStateDir(base);
  if (!d) return 0; // no long run here: do not interfere
  const u = measureUsage(d, true, payload.session_id, payload.transcript_path);
  const s = summarize(d, u);
  const counter = path.join(d, ".hook_count");
  if (STOP_OK.has(s.status) || s.total === 0) {
    fs.rmSync(counter, { force: true });
    return 0;
  }
  const openN = s.criteria.pending + s.criteria.failed;
  if (openN === 0) return 0; // everything verified; only the report/status is left — let it stop

  let maxCont = parseInt(process.env.LONGRUN_MAX_CONTINUES || cfgGet("limits.max_hook_continues", base, null) || 30, 10);
  if (Number.isNaN(maxCont)) maxCont = 30; // 0 is valid: never force a continuation
  const sig = `${s.status}|${s.phase}|${s.criteria.passed}|${s.plan_tasks_done}`;
  let data = { sig, count: 0 };
  if (isFile(counter)) {
    try {
      data = JSON.parse(readText(counter));
    } catch {
      /* keep default */
    }
  }
  if (data.sig !== sig) data = { sig, count: 0 }; // progress since last block → reset
  data.count = (parseInt(data.count, 10) || 0) + 1;
  fs.writeFileSync(counter, JSON.stringify(data));
  if (data.count > maxCont) return 0; // no progress for too many forced continuations: stop forcing

  const budget = u?.budget?.status;
  if (budget === "EXCEEDED") {
    data.budget_blocks = (parseInt(data.budget_blocks, 10) || 0) + 1;
    fs.writeFileSync(counter, JSON.stringify(data));
    if (data.budget_blocks > BUDGET_BLOCKS) return 0; // already told to pause: let it stop
    const reason =
      `smart-long-run budget exceeded (${usage.budgetLine(u)}). Do not start new work. Pause the run now: ` +
      `in ${path.basename(d)}/STATE.md set status: PAUSED and stop_reason: ${u.budget.reason}, write a precise ` +
      `'Next step'; write REPORT.md with status PAUSED, what is done/open and the block from ` +
      `\`node ${path.join(SCRIPTS_DIR, "usage.mjs")} --markdown\`; then stop.`;
    console.log(JSON.stringify({ decision: "block", reason }));
    return 0;
  }

  const ids = s.open.slice(0, 10).map((x) => x.id).join(", ");
  let reason =
    `smart-long-run is not finished: status ${s.status}, phase ${s.phase}, ` +
    `${openN} open criteria (${ids}). Re-read ${path.basename(d)}/STATE.md and continue from 'Next step'. ` +
    `If you are truly blocked or need the user, set status to BLOCKED or WAITING_USER in ` +
    `STATE.md and write the report. (forced continuation ${data.count}/${maxCont})`;
  if (budget === "WARN") reason += ` Budget almost used (${usage.budgetLine(u)}): ${usage.advice("WARN")}`;
  console.log(JSON.stringify({ decision: "block", reason }));
  return 0;
}

function main(argv) {
  if (argv.includes("--hook")) return hookMode();
  const args = argv.filter((a) => !a.startsWith("--"));
  const base = args[0] || process.cwd();
  const json = argv.includes("--json");

  if (argv.includes("--all")) {
    const dirs = findAllStateDirs(base);
    if (!dirs.length) {
      console.log(`no long-run runs found in ${resolvePath(base)}`);
      return 1;
    }
    const summaries = dirs.map((d) => summarize(d, measureUsage(d)));
    if (json) console.log(JSON.stringify(summaries, null, 2));
    else {
      console.log(`smart-long-run: ${summaries.length} run(s) found\n`);
      for (const s of summaries) {
        printHuman(s);
        console.log("-".repeat(50));
      }
    }
    return 0;
  }

  const d = findStateDir(base);
  if (!d) {
    console.log(`no long-run state (.longrun/STATE.md) in ${resolvePath(base)} or above`);
    return 1;
  }
  const s = summarize(d, measureUsage(d));
  if (json) console.log(JSON.stringify(s, null, 2));
  else printHuman(s);
  return 0;
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
