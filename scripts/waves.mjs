#!/usr/bin/env node
/**
 * What can be worked on now, and what can run at the same time — from the `after:` and `files:`
 * fields of DONE.md.
 *
 * Usage:
 *   node waves.mjs [dir] [--parallel N] [--json]
 *   node waves.mjs [dir] --stages [--parallel N] [--json]   the whole schedule: every stage, parallel or sequential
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
import { get as cfgGet, projectRoot } from "./config_get.mjs";
import { latestEvidence } from "./guard.mjs";
import { isMain, parseArgs } from "./lib.mjs";
import { assess } from "./resources.mjs";
import { parseDone, parsePlan, parseState } from "./state.mjs";
import { findStateDir } from "./statedir.mjs";

const CHECK_SECTION = /nothing broken|nada quebrado/i;

/**
 * What a declared path or glob may name, as a string prefix: `src/x/**` → "src/x/", `src/x/Header*` →
 * "src/x/Header" (only names that start that way — not the whole folder), `src/x/` → "src/x/".
 * A plain path (`src/app.ts`, `packages/shared`) names itself and everything under it: "<path>/".
 */
/** Test globs (tests/**, __tests__, *.test.*, *.spec.*, test_*.py) say nothing about who owns the work: ignored for umbrellas. */
function isTestGlob(p) {
  const s = String(p).trim().replace(/\\/g, "/").replace(/^\.\//, "");
  return /^(?:.*\/)?tests?\//.test(s) || /(?:^|\/)__tests__\//.test(s) || /\.(?:test|spec)\./.test(s) || /(?:^|\/)test_[^/]*\.py$/.test(s);
}

function cover(p) {
  const s = String(p).trim().replace(/\\/g, "/").replace(/^\.\//, "");
  const i = s.search(/[*?[{]/);
  if (i !== -1) return s.slice(0, i);
  return s.endsWith("/") ? s : s + "/";
}

/** Whether two declared file patterns may name the same file (conservative, but a glob in a name stays in that name). */
export function overlaps(x, y) {
  const a = cover(x);
  const b = cover(y);
  return a.startsWith(b) || b.startsWith(a);
}

/** A declared pattern as a RegExp over project-relative paths (a plain path also matches what is under it). */
export function globRe(p) {
  const s = String(p).trim().replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
  if (!/[*?[{]/.test(s)) return new RegExp(`^${s.replace(/[.+^$()|\\]/g, "\\$&")}(?:/.*)?$`);
  let re = "";
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "*" && s[i + 1] === "*") {
      re += s[i + 2] === "/" ? "(?:.*/)?" : ".*";
      i += s[i + 2] === "/" ? 2 : 1;
    } else if (ch === "*") re += "[^/]*";
    else if (ch === "?") re += "[^/]";
    else if (ch === "{") re += "(?:";
    else if (ch === "}") re += ")";
    else if (ch === "," && re.lastIndexOf("(?:") > re.lastIndexOf(")")) re += "|";
    else re += ch.replace(/[.+^$()|\\[\]]/g, "\\$&");
  }
  return new RegExp(`^${re}(?:/.*)?$`);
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

/** `limits.max_parallel_agents` of the run's project (2 when unset): the plan's width, before any load adjustment. */
export function configuredParallel(d) {
  const n = parseInt(cfgGet("limits.max_parallel_agents", projectRoot(d), null) || 2, 10);
  return Number.isNaN(n) || n < 1 ? 2 : n;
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
  const n = Math.max(1, parallel ?? assess(configuredParallel(d)).parallel);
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

/**
 * The whole schedule, not only the next batch: the open work criteria laid out in stages, in order.
 * A stage is `parallel` (up to N criteria that wait for nothing still open and declare disjoint files —
 * one subagent each, at once) or `sequential` (one after another in the main session or one subagent;
 * consecutive single-criterion steps are merged). Real runs mix both: e.g. sequential → parallel →
 * sequential. Criteria on a cycle or after an unknown id end in a last `blocked` stage.
 */
export function schedule(d, { parallel = null, all = false } = {}) {
  const w = waves(d, { parallel });
  const n = w.parallel;
  const crits = parseDone(d);
  const ids = new Set(crits.map((c) => c.id));
  const byId = new Map(crits.map((c) => [c.id, c]));
  // all: the schedule the contract allows from scratch, whatever is already done (to judge how the run went)
  const placed = new Set(all ? [] : w.done);
  let left = (all ? crits.filter((c) => !CHECK_SECTION.test(c.section) && c.status !== "disputed").map((c) => c.id)
    : [...w.ready.map((x) => x.id), ...w.waiting.map((x) => x.id)]).map((id) => byId.get(id));
  const raw = [];
  while (left.length) {
    const level = left.filter((c) => c.after.every((x) => placed.has(x) || !ids.has(x)));
    if (!level.length) {
      raw.push({ mode: "blocked", ids: left.map((c) => c.id) });
      break;
    }
    let pool = level.slice();
    while (pool.length) {
      const batch = [];
      for (const c of pool) {
        if (!c.files.length || batch.length >= n) continue;
        if (!batch.some((b) => shareFiles(b, c))) batch.push(c);
      }
      if (!batch.length) batch.push(pool[0]);
      pool = pool.filter((c) => !batch.includes(c));
      raw.push({ mode: batch.length > 1 ? "parallel" : "sequential", ids: batch.map((c) => c.id) });
    }
    for (const c of level) placed.add(c.id);
    left = left.filter((c) => !placed.has(c.id));
  }
  const stages = [];
  for (const st of raw) {
    const prev = stages.at(-1);
    if (st.mode === "sequential" && prev?.mode === "sequential") prev.ids.push(...st.ids);
    else stages.push({ ...st, ids: [...st.ids] });
  }
  stages.forEach((st, i) => {
    st.n = i + 1;
    st.after = [...new Set(st.ids.flatMap((id) => byId.get(id).after).filter((x) => !st.ids.includes(x)))];
  });
  return { parallel: n, done: w.done, stages, cycles: w.cycles, unknown: w.unknown };
}

const WORKING = new Set(["plan", "execution", "rework", "plano", "execução", "execucao", "retrabalho"]);

/**
 * What the agent skipped on the way into execution, as warnings for `usage.mjs --check`, status.mjs
 * and the stop hook: PLAN.md missing or still the template, steps without detail, a parallel stage
 * worked in the main session, open criteria that declare no `files:` (nothing can run in parallel),
 * an "umbrella" criterion whose files cover the others, a schedule that is all serial, a broken
 * `after:` graph. Empty outside plan / execution / rework.
 */
export function planWarnings(d, w = null) {
  const st = parseState(d);
  if (!WORKING.has(String(st.phase || "").toLowerCase())) return [];
  const out = [];
  w = w || waves(d, { parallel: 1 });
  const open = w.ready.length + w.waiting.length;
  const crits = parseDone(d).filter((c) => !CHECK_SECTION.test(c.section));
  const plan = parsePlan(d);
  if (!plan.exists) {
    if (open >= 2) out.push("no PLAN.md: run `plan.mjs draft` and detail every step (phase 2) before more execution");
  } else if (plan.template || !plan.tasks.length) {
    out.push("PLAN.md is still the template: run `plan.mjs draft --force`, then detail every step (phase 2) before more execution");
  } else {
    for (const u of plan.unrecognized || []) out.push(`PLAN.md line ${u.line}: stage heading not recognized — end it with '· parallel' or '· sequential'`);
    const vague = plan.tasks.filter((t) => t.status !== "done" && (t.placeholder || !t.details.length));
    if (vague.length) out.push(`plan steps without detail (how / check): ${vague.slice(0, 8).map((t) => t.id).join(", ")} — fill them in PLAN.md`);
    const solo = plan.stages.filter((s) => s.mode === "parallel" && s.tasks.length > 1 &&
      s.tasks.filter((t) => t.status !== "pending").length > 1 && s.tasks.every((t) => t.status === "pending" || /^main/i.test(t.by)));
    for (const s of solo) out.push(`stage ${s.n} is parallel but its steps ran in the main session: spawn one subagent per step, in the same turn`);
  }
  if (open >= 2 && !crits.some((c) => c.files.length || c.after.length)) {
    out.push(`${open} open criteria and none declares after: / files: — nothing can run in parallel. Add them to DONE.md ` +
      "(scheduling hints, not contract: no re-seal needed), then run waves.mjs (references/parallel.md)");
  }
  const openIds = new Set([...w.ready.map((c) => c.id), ...w.waiting.map((x) => x.id)]);
  const umbrellas = [];
  for (const c of crits.filter((x) => openIds.has(x.id))) {
    const cf = c.files.filter((f) => !isTestGlob(f));
    if (!cf.length) continue;
    const anc = new Set();
    const walk = [...(c.after || [])];
    while (walk.length) {
      const id = walk.pop();
      if (anc.has(id)) continue;
      anc.add(id);
      walk.push(...(crits.find((o) => o.id === id)?.after || []));
    }
    const covered = crits.filter((o) => {
      const of = o.files.filter((f) => !isTestGlob(f));
      return o !== c && !anc.has(o.id) && of.length && of.every((f) => cf.some((g) => cover(f).startsWith(cover(g))));
    });
    if (covered.length >= 3) umbrellas.push({ c, cf, n: covered.length });
  }
  const tail = "it can never run alongside them; a check of the whole belongs in \"Nothing broken\"";
  if (umbrellas.length === 1) {
    const { c, cf, n } = umbrellas[0];
    out.push(`${c.id} files: ${cf.join(", ")} covers ${n} other criteria — ${tail}`);
  } else if (umbrellas.length > 1) {
    const ns = umbrellas.map((u) => u.n);
    const lo = Math.min(...ns), hi = Math.max(...ns);
    out.push(`${umbrellas.map((u) => u.c.id).join(", ")} files: cover ${lo === hi ? lo : `${lo}–${hi}`} other criteria each — ${tail}`);
  }
  if (open >= 5) {
    const sch = safeSchedule(d, Math.max(2, configuredParallel(d)));
    const par = sch ? sch.stages.filter((s) => s.mode === "parallel").length : 0;
    if (sch && !par) out.push(`the schedule is fully serial (${open} open criteria, no parallel stage): check that every after: is a real dependency and files: are as narrow as the work`);
  }
  if (w.cycles.length) out.push(`cycle in after: ${w.cycles.map((c) => c.join(" → ")).join("; ")}`);
  for (const u of w.unknown) out.push(`${u.id} after ${u.dep}: no such criterion`);
  return out;
}

function safeSchedule(d, parallel) {
  try {
    return schedule(d, { parallel });
  } catch {
    return null;
  }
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
      "--stages": { name: "stages", type: "bool" },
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
  if (a.stages) {
    const sch = schedule(d, { parallel: Number.isNaN(p) || p === null ? configuredParallel(d) : p });
    if (a.json) console.log(JSON.stringify(sch, null, 2));
    else {
      console.log(`stages: ${d}  (up to ${sch.parallel} at once)`);
      for (const s of sch.stages) {
        console.log(`  ${String(s.n).padStart(2)} · ${s.mode.padEnd(10)} ${s.ids.join(s.mode === "parallel" ? " + " : " → ")}` +
          (s.after.length ? `   (after ${s.after.join(", ")})` : ""));
      }
      if (!sch.stages.length) console.log("  no open work criteria");
    }
    return sch.cycles.length || sch.unknown.length ? 1 : 0;
  }
  const w = waves(d, { parallel: Number.isNaN(p) ? null : p });
  if (a.json) console.log(JSON.stringify(w, null, 2));
  else printHuman(d, w);
  return w.cycles.length || w.unknown.length ? 1 : 0;
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
