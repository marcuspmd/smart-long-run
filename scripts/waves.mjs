#!/usr/bin/env node
/**
 * What can be worked on now, and what can run at the same time — from the `after:` and `files:`
 * fields of DONE.md.
 *
 * Usage:
 *   node waves.mjs [dir] [--parallel N] [--json]
 *
 * A criterion line may say what it waits for and which files its work touches:
 *     - [ ] D4 (R2) — GET /x exposes … | verify: `npm test -- x` | after: D3 | files: src/x/**, src/app.module.ts | attempts: 0
 * Both fields are scheduling hints, not contract: they stay out of the sealed hash, so they may be
 * corrected after the gate. A criterion without `after:` waits for nothing.
 *
 * Only the work criteria count (every section except "Nothing broken": those are checks of the
 * whole, run in verification). A criterion is
 *   done     marked [x], or its command (`verify:` in backticks) passed in verify.mjs for its current wording
 *   ready    pending or failed ([ ] / [!]) and everything in its `after:` is done
 *   waiting  something in its `after:` is not done yet (or does not exist, or is part of a cycle)
 * Disputed criteria ([?]) wait for the user and are left out.
 *
 * The next batch is what may be handed to subagents at once: up to N ready criteria (N from
 * --parallel, else `resources.mjs`'s `parallel:`) whose declared `files:` do not overlap. A ready
 * criterion without `files:` may touch anything, so it is never batched with another one: it is
 * listed apart, to run alone (or declare its files).
 * Exit code: 0, or 1 when there is a cycle or an unknown dependency.
 * Node.js 18+, built-in modules only.
 */
import path from "node:path";
import { get as cfgGet, projectRoot } from "./config_get.mjs";
import { latestEvidence } from "./guard.mjs";
import { isFile, isMain, parseArgs, readText } from "./lib.mjs";
import { assess } from "./resources.mjs";
import { parseDone, parseState } from "./state.mjs";
import { findStateDir } from "./statedir.mjs";

const CHECK_SECTION = /nothing broken|nada quebrado/i;

/** The fixed part of a path or glob: everything before the first wildcard, cut at a "/". */
function base(p) {
  const s = String(p).replace(/\\/g, "/").replace(/^\.\//, "");
  const i = s.search(/[*?[{]/);
  if (i === -1) return { path: s.replace(/\/+$/, ""), dir: s.endsWith("/") };
  return { path: s.slice(0, i).replace(/\/[^/]*$/, "").replace(/\/+$/, ""), dir: true };
}

const under = (a, b) => a.path === b.path || (b.dir && (b.path === "" || a.path.startsWith(b.path + "/")));

/** Whether two declared file patterns may name the same file (conservative: a glob covers its whole folder). */
export function overlaps(x, y) {
  const a = base(x);
  const b = base(y);
  return under(a, b) || under(b, a);
}

const shareFiles = (a, b) => a.files.some((x) => b.files.some((y) => overlaps(x, y)));

/** Criterion ids that sit on a cycle of `after:` edges. */
function cycles(work) {
  const byId = new Map(work.map((c) => [c.id, c]));
  const color = new Map();
  const found = [];
  const visit = (id, stack) => {
    color.set(id, 1);
    stack.push(id);
    for (const dep of byId.get(id).after) {
      if (!byId.has(dep)) continue;
      if (color.get(dep) === 1) found.push(stack.slice(stack.indexOf(dep)).concat(dep));
      else if (!color.get(dep)) visit(dep, stack);
    }
    stack.pop();
    color.set(id, 2);
  };
  for (const c of work) if (!color.get(c.id)) visit(c.id, []);
  return found;
}

/** The schedule of a run: what is done, ready, waiting, and the next batch to run in parallel. */
export function waves(d, { parallel = null } = {}) {
  const crits = parseDone(d);
  const latest = latestEvidence(d);
  const ids = new Set(crits.map((c) => c.id));
  const isDone = (c) => c.status === "passed" ||
    (c.status === "pending" && !!c.command && latest.get(c.id)?.exit === 0 && latest.get(c.id)?.hash === c.hash);
  const doneIds = new Set(crits.filter(isDone).map((c) => c.id));

  const work = crits.filter((c) => !CHECK_SECTION.test(c.section) && c.status !== "disputed");
  const cyc = cycles(work);
  const onCycle = new Set(cyc.flat());
  const unknown = [];
  const out = { done: [], ready: [], waiting: [], batch: [], alone: [], cycles: cyc, unknown };

  for (const c of work) {
    for (const dep of c.after) if (!ids.has(dep)) unknown.push({ id: c.id, dep });
    if (doneIds.has(c.id)) {
      out.done.push(c.id);
      continue;
    }
    const on = c.after.filter((x) => !doneIds.has(x));
    if (on.length || onCycle.has(c.id)) out.waiting.push({ id: c.id, on });
    else out.ready.push({ id: c.id, files: c.files, status: c.status });
  }

  // the limit of the run's project (not of the directory this runs from), lowered under load
  const cfgN = parseInt(cfgGet("limits.max_parallel_agents", projectRoot(d), null) || 2, 10);
  const n = Math.max(1, parallel ?? assess(Number.isNaN(cfgN) ? 2 : cfgN).parallel);
  for (const c of out.ready) {
    if (!c.files.length) {
      out.alone.push(c.id);
      continue;
    }
    if (out.batch.length < n && !out.batch.some((b) => shareFiles(b, c))) out.batch.push(c);
  }
  out.batch = out.batch.map((c) => c.id);
  if (!out.batch.length && out.alone.length) out.batch = [out.alone.shift()];
  out.parallel = n;
  return out;
}

const WORKING = new Set(["execution", "rework", "execução", "execucao", "retrabalho"]);

/**
 * What the agent skipped on the way into execution, as warnings for `usage.mjs --check`, status.mjs
 * and the stop hook: a full-mode run with PLAN.md still the template, open criteria that declare no
 * `files:` (so nothing can run in parallel), a broken `after:` graph. Empty outside execution / rework.
 */
export function planWarnings(d, w = null) {
  const st = parseState(d);
  if (!WORKING.has(String(st.phase || "").toLowerCase())) return [];
  const out = [];
  if (String(st.mode || "").toLowerCase() === "full") {
    const f = path.join(d, "PLAN.md");
    const plan = isFile(f) ? readText(f) : "";
    const tasks = (plan.match(/^\s*-\s*\[[ xX]\]\s*\S/gm) || []).length;
    if (!plan || /<(task|name|risk)>/.test(plan) || !tasks) {
      out.push("PLAN.md is still the template (mode: full): write phase 2 — milestones and tasks pointing at the criteria, in waves — before more execution");
    }
  }
  w = w || waves(d, { parallel: 1 });
  const open = w.ready.length + w.waiting.length;
  const crits = parseDone(d).filter((c) => !CHECK_SECTION.test(c.section));
  if (open >= 2 && !crits.some((c) => c.files.length || c.after.length)) {
    out.push(`${open} open criteria and none declares after: / files: — nothing can run in parallel. Add them to DONE.md ` +
      "(scheduling hints, not contract: no re-seal needed), then run waves.mjs (references/parallel.md)");
  }
  if (w.cycles.length) out.push(`cycle in after: ${w.cycles.map((c) => c.join(" → ")).join("; ")}`);
  for (const u of w.unknown) out.push(`${u.id} after ${u.dep}: no such criterion`);
  return out;
}

/** One line for status.mjs: "ready: D5, D6 · waiting: D4 ← D3". Empty when there is no open work. */
export function waveLine(w) {
  const parts = [];
  if (w.ready.length) parts.push(`ready: ${w.ready.map((c) => c.id).join(", ")}`);
  if (w.waiting.length) parts.push(`waiting: ${w.waiting.map((x) => `${x.id} ← ${x.on.join(", ") || "cycle"}`).join(" · ")}`);
  if (w.batch.length > 1) parts.push(`next batch: ${w.batch.join(" + ")}`);
  return parts.join("  |  ");
}

function printHuman(d, w) {
  console.log(`waves: ${d}`);
  console.log(`  done:     ${w.done.join(" ") || "—"}`);
  console.log(`  ready:    ${w.ready.map((c) => c.id + (c.status === "failed" ? " [!]" : "")).join(" ") || "—"}`);
  console.log(`  waiting:  ${w.waiting.map((x) => `${x.id} ← ${x.on.join(", ") || "cycle"}`).join(" · ") || "—"}`);
  if (w.batch.length) {
    console.log(`  next batch (parallel ${w.parallel}): ${w.batch.join(" + ")}` +
      (w.batch.length > 1 ? " — declared files do not overlap: one subagent each" : ""));
  }
  if (w.alone.length) console.log(`  run alone (no files: declared): ${w.alone.join(" ")}`);
  for (const c of w.cycles) console.log(`  ⚠ cycle: ${c.join(" → ")} — fix the after: fields`);
  for (const u of w.unknown) console.log(`  ⚠ ${u.id} after ${u.dep}: no such criterion`);
  if (!w.ready.length && !w.waiting.length) console.log("  no open work criteria — go to verification");
}

function main(argv) {
  let a;
  let pos;
  try {
    ({ opts: a, positionals: pos } = parseArgs(argv, {
      "--parallel": { name: "parallel", type: "string" },
      "--json": { name: "json", type: "bool" },
    }));
  } catch (e) {
    console.error(`waves.mjs: ${e.message}`);
    return 2;
  }
  const d = findStateDir(pos[0] || process.cwd());
  if (!d) {
    console.log("no long-run state (.longrun/…/STATE.md) here or above");
    return 1;
  }
  const p = a.parallel === null ? null : parseInt(a.parallel, 10);
  const w = waves(d, { parallel: Number.isNaN(p) ? null : p });
  if (a.json) console.log(JSON.stringify(w, null, 2));
  else printHuman(d, w);
  return w.cycles.length || w.unknown.length ? 1 : 0;
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
