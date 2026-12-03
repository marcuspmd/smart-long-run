#!/usr/bin/env node
/**
 * Status of a smart-long-run task (.longrun/).
 *
 * Usage:
 *   node status.mjs [dir]           human-readable summary
 *   node status.mjs [dir] --json    JSON summary
 *   node status.mjs --all [--json]  every run (concurrent and per-run folders)
 *   node status.mjs --hook          stop hook (kept for hooks installed before 1.3; see stop-hook.mjs)
 *
 * Without a dir: $LONGRUN_RUN, the run this agent session is attached to, the `current`
 * pointer, then an unfinished run (statedir.mjs).
 * Config (.ai/long-run.yml, then ~/.ai/long-run.yml): state.dir, limits.max_failures_per_criterion,
 * and the budget keys read by usage.mjs.
 * Node.js 18+, built-in modules only. Accepts the older Portuguese keys as well.
 */
import { resolvePath } from "./config_get.mjs";
import * as guard from "./guard.mjs";
import { isMain } from "./lib.mjs";
import { parseDone, parseState } from "./state.mjs";
import { findAllStateDirs, findStateDir } from "./statedir.mjs";
import { summarize } from "./summary.mjs";
import * as usage from "./usage.mjs";
import { closingGaps, progressLine } from "./plan.mjs";
import { planWarnings, waveLine, waves } from "./waves.mjs";

export { parseDone, parseState, summarize };

function withWaves(s) {
  try {
    s.waves = waves(s.dir);
    s.plan_warnings = planWarnings(s.dir, s.waves);
  } catch {
    s.waves = null; // scheduling hints are optional: never break status
    s.plan_warnings = [];
  }
  return s;
}

function measureUsage(d) {
  try {
    return usage.measure(d);
  } catch {
    return null; // usage accounting is optional: never break status
  }
}

function printHuman(s) {
  const c = s.criteria;
  console.log(`smart-long-run: ${s.dir}` + (s.run ? `  (run: ${s.run})` : ""));
  console.log(`  phase: ${s.phase}  |  status: ${s.status}  |  mode: ${s.mode}  |  gate: ${s.gate}  |  ` +
    (s.followup != null
      ? `round ${s.round_since_followup}/${s.max_rounds} since follow-up ${s.followup} (run total ${s.verification_round})`
      : `round ${s.verification_round}/${s.max_rounds}`) + `${s.early_rounds ? ` (+${s.early_rounds} early, not counted)` : ""}`);
  const pl = progressLine(s.plan);
  if (pl) console.log(`  plan: ${pl}  (plan.mjs)`);
  console.log(`  criteria: ${c.passed}/${s.total} passed, ${c.failed} failed, ${c.pending} pending, ${c.disputed} disputed`);
  for (const x of s.open) console.log(`    - ${x.id} [${x.status}, ${x.attempts} att.] ${x.text.slice(0, 90)}`);
  if (s.stuck.length) console.log(`  ⚠ ${s.stuck_at}+ failed attempts (change approach): ` + s.stuck.map((x) => x.id).join(", "));
  if (s.provisional.length) console.log("  provisional (no gate): " + s.provisional.join(", "));
  const w = s.waves && waveLine(s.waves);
  if (w) console.log(`  ${w}  (waves.mjs)`);
  for (const x of s.plan_warnings || []) console.log(`  ⚠ ${x}`);
  if (["verification", "report", "verificação", "relatório"].includes(String(s.phase).toLowerCase()) || s.status === "DONE") {
    let gaps = [];
    try {
      gaps = closingGaps(s.dir, { u: s.usage });
    } catch {
      gaps = [];
    }
    for (const g of gaps) console.log(`  ⚠ not closed: ${g}`);
  }
  if (s.in_progress) console.log(`  in progress: ${s.in_progress.slice(0, 200)}`);
  if (s.next_step) console.log(`  next step: ${s.next_step.slice(0, 200)}`);
  if (s.status === "PAUSED" && !["", "none"].includes(s.stop_reason)) {
    console.log(s.stop_reason === "user" ? "  paused by the user — resume when they say so" : `  paused: ${s.stop_reason} — resume with a new budget (see SKILL.md, phase 0)`);
  }
  if (s.integrity) console.log(`  integrity: ${guard.summaryLine(s.integrity)}`);
  if (s.usage) console.log(`  usage: ${usage.statusLine(s.usage)}`);
}

async function main(argv) {
  if (argv.includes("--hook")) return (await import("./stop-hook.mjs")).main(argv);
  const args = argv.filter((a) => !a.startsWith("--"));
  const base = args[0] || process.cwd();
  const json = argv.includes("--json");

  if (argv.includes("--all")) {
    const dirs = findAllStateDirs(base);
    if (!dirs.length) {
      console.log(`no long-run runs found in ${resolvePath(base)}`);
      return 1;
    }
    const summaries = dirs.map((d) => withWaves(summarize(d, measureUsage(d))));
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
  const s = withWaves(summarize(d, measureUsage(d)));
  if (json) console.log(JSON.stringify(s, null, 2));
  else printHuman(s);
  return 0;
}

if (isMain(import.meta.url)) main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
