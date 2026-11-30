#!/usr/bin/env node
/**
 * Audit a run against the skill's current rules — in a second, on a run already done or still going.
 * Change a script, audit the same run again: no hour-long run to see what the rules now say.
 *
 * Usage:
 *   node audit.mjs [dir]          one run (dir = the run folder, or a project: its current run)
 *   node audit.mjs --all          every run of the project
 *   node audit.mjs [dir] --json   machine-readable (the eval grader `type: audit` reads it)
 *
 * It reads the run's own files and the transcripts of the sessions attached to it (Claude Code, Antigravity,
 * Codex, Gemini CLI) and answers:
 *   - who did each step: the subagent behind every `by: subagent`, or none (the same match `plan.mjs done` makes)
 *   - who judged each verification round: the verifier subagent, or a self-check (with its deviation, if any)
 *   - repeated `step started` / `step done` entries in LOG.md
 *   - the contract lock against the gate
 *   - whether the stop hook would let the run end as DONE now, and every reason it would not
 * Read-only: it never writes to the run (no seal, no checkpoint, no counters).
 * Exit 0 = DONE would be allowed (or the run is not claiming DONE yet), 3 = findings that hold DONE.
 */
import fs from "node:fs";
import path from "node:path";
import { get as cfgGet, projectRoot } from "./config_get.mjs";
import { DEFAULT_MODELS, models, resolveEnvironment } from "./env.mjs";
import { isFile, isMain, parseArgs, readText } from "./lib.mjs";
import * as guard from "./guard.mjs";
import { attribute, canSpawn, closingGaps, parallelStep, stepStarts, transcriptsReadable } from "./plan.mjs";
import { loadMeta } from "./session.mjs";
import { parsePlan } from "./state.mjs";
import { findAllStateDirs, findStateDir } from "./statedir.mjs";
import { summarize } from "./summary.mjs";
import { measure } from "./usage.mjs";
import { readRounds } from "./verification.mjs";

const hhmm = (ms) => (ms ? new Date(ms).toTimeString().slice(0, 5) : "--:--");

/** "step started: X" twice with no "step done: X" between, and "step done: X" twice with no start between. */
export function logRepeats(d) {
  const f = path.join(d, "LOG.md");
  if (!isFile(f)) return [];
  const last = new Map();
  const out = [];
  for (const m of readText(f).matchAll(/^## (\S+ \S+) — step (started|done): (.+)$/gm)) {
    const ids = m[2] === "started" ? m[3].split(/\s*\+\s*/) : [m[3].split(/\s+—\s+/)[0]];
    for (const id of ids.map((x) => x.trim())) {
      if (last.get(id) === m[2]) out.push({ id, kind: m[2], at: m[1] });
      last.set(id, m[2]);
    }
  }
  return out;
}

const safeModels = (root, env) => {
  try {
    return DEFAULT_MODELS[env] ? models(root, env) : {};
  } catch {
    return {};
  }
};
const CLASSES = ["explore", "mechanical", "implement", "complex", "verifier"];

/** The `spawn (<class> → <model>): <task>` entries of LOG.md, one per class/model pair, with the step ids they name. */
export function spawnLog(d) {
  const f = path.join(d, "LOG.md");
  if (!isFile(f)) return [];
  const out = [];
  for (const h of readText(f).matchAll(/^## \S+ \S+ — (.*\bspawn\b.*)$/gm)) {
    // "spawn (implement → sonnet): T1.1 · spawn (mechanical → haiku): T1.2" · "spawn (complex → opus): T5.1; (implement → sonnet): T5.2"
    for (const m of h[1].matchAll(/\(\s*([a-z]+)\s*→\s*([^),]+?)\s*(?:,[^)]*)?\)\s*:?\s*([^·;]*)/g)) {
      out.push({ kind: m[1], model: m[2].trim(), ids: m[3].match(/\bT\d+(?:\.\d+)+\b/g) || [] });
    }
  }
  return out;
}

/**
 * Every step a subagent did, against the spawn log: a step with no `spawn (<class> → <model>)` line naming it (with
 * the model it ran on), and a logged one that ran on another model than its line says
 * (datasul-consult: 33 implement subagents, 2 spawn lines, 6 of them on opus with no `complex` recorded).
 */
export function spawnFindings(d, steps, u) {
  const log = spawnLog(d);
  const root = projectRoot(d);
  const env = resolveEnvironment(root)[0];
  const mdl = safeModels(root, env);
  const conf = Object.fromEntries(CLASSES.map((c) => [c, mdl[c]?.config || String(cfgGet(`models.${c}`, root, "") || "")]));
  const runs = new Map((u?.subagents || []).map((r) => [`${r.provider}|${r.id}`, r]));
  const family = (m) => (String(m).toLowerCase().match(/opus|sonnet|haiku|fable|flash-lite|flash|pro|inherit/) || [String(m).toLowerCase()])[0];
  const unlogged = [];
  const mismatched = [];
  for (const t of steps) {
    if (!t.subagent) continue;
    const actual = runs.get(`${t.subagent.provider}|${t.subagent.id}`)?.model || null;
    const entry = log.find((e) => e.ids.includes(t.id));
    if (!entry) {
      unlogged.push({ id: t.id, actual });
      continue;
    }
    const want = CLASSES.includes(entry.model) ? conf[entry.model] : entry.model;
    if (actual && want && !/inherit/i.test(want) && family(actual) !== family(want)) mismatched.push({ id: t.id, actual, want, kind: entry.kind });
  }
  return { unlogged, mismatched };
}

export function audit(d) {
  let u = null;
  try {
    u = measure(d);
  } catch {
    u = null;
  }
  const meta = loadMeta(d);
  const providers = [...new Set(meta.sessions.map((s) => s.provider || "claude"))];
  const provider = providers[0] || null;
  const plan = parsePlan(d);
  const rounds = readRounds(d);
  const readable = transcriptsReadable(u);
  const who = attribute(d, u, { plan, rounds });
  const startsAt = stepStarts(d);
  const steps = plan.tasks.map((t) => {
    const run = who.steps.get(t.id);
    return {
      id: t.id, title: t.title, status: t.status, by: t.by || "main", parallel: parallelStep(d, t, plan),
      started: startsAt[t.id] || null,
      subagent: /subagent/i.test(t.by || "") ? (run ? { provider: run.provider, id: run.id, description: run.description } : null) : undefined,
    };
  });
  const claimed = new Set([...who.steps.values(), ...who.rounds.values()].filter(Boolean).map((r) => `${r.provider}|${r.id}`));
  const extra = (u?.subagents || []).filter((r) => !claimed.has(`${r.provider}|${r.id}`))
    .map((r) => ({ provider: r.provider, id: r.id, description: r.description, start: r.start }));
  const roundsOut = rounds.map((r) => {
    const self = /self/i.test(String(r.by || ""));
    const run = who.rounds.get(r.round);
    return { round: r.round, early: !!r.early, by: r.by, final: r.final, deviation: r.deviation || null,
      subagent: self ? null : run ? { provider: run.provider, id: run.id, description: run.description } : null };
  });
  const spawns = spawnFindings(d, steps, u);
  const lock = guard.readLock(d);
  const s = summarize(d, u);
  const gaps = closingGaps(d, { u, provider });
  const findings = s.integrity?.sealed ? s.integrity.violations.filter((v) => v.blocking) : [];
  const repeats = logRepeats(d);
  const open = s.criteria.pending + s.criteria.failed;
  const hold = [
    ...(open ? [`${open} criteria not passed (${s.open.slice(0, 10).map((c) => c.id).join(", ")})`] : []),
    ...findings.map((v) => `integrity: ${v.id} (${v.detail})`),
    ...gaps,
  ];
  const checks = {
    all_subagent_steps_confirmed: readable && steps.filter((t) => t.subagent !== undefined && t.status === "done").every((t) => t.subagent),
    parallel_steps_by_subagent: steps.filter((t) => t.parallel && t.status === "done").every((t) => t.subagent),
    closing_round_independent: (() => {
      const c = roundsOut.filter((r) => !r.early).at(-1);
      return !!c && (!!c.subagent || (/self/i.test(String(c.by || "")) && (!!c.deviation || !canSpawn(provider, u))));
    })(),
    no_repeated_log_entries: repeats.length === 0,
    spawns_logged_with_their_model: !spawns.unlogged.length && !spawns.mismatched.length,
    lock_gate_closed: !lock || guard.gateClosed(lock.gate),
    done_allowed: hold.length === 0,
  };
  return {
    dir: d, run: s.run || path.basename(d), status: s.status, phase: s.phase, providers, transcripts: readable,
    subagents_seen: u?.subagents?.length ?? null, steps, rounds: roundsOut, extra_subagents: extra, repeats, spawns,
    lock: lock ? { gate: lock.gate, gate_was: lock.gate_was || null, state_gate: s.gate } : null,
    hold, checks,
  };
}

const ok = (b) => (b ? "✓" : "✗");

export function human(a) {
  const out = [`run ${a.run} — ${a.status} · phase ${a.phase} · ${a.providers.join(", ") || "no session attached"}` +
    ` · transcripts ${a.transcripts ? `read (${a.subagents_seen} subagent(s))` : "not readable — subagent claims cannot be checked"}`];
  out.push("", "steps");
  for (const t of a.steps) {
    const mark = { done: "[x]", active: "[~]", failed: "[!]", pending: "[ ]" }[t.status];
    const who = t.subagent === undefined ? t.by : t.subagent ? `subagent ✓ ${t.subagent.provider} ${String(t.subagent.id).slice(0, 8)} ${t.subagent.description || ""}`.trim()
      : `subagent ✗ none ran for it${a.transcripts ? "" : " (unconfirmed)"}`;
    out.push(`  ${mark} ${t.id.padEnd(5)} ${hhmm(t.started)} ${t.parallel ? "par" : "seq"}  ${who}`);
  }
  if (a.extra_subagents.length) out.push(`  other subagents (explore, retries…): ${a.extra_subagents.map((r) => `${String(r.id).slice(0, 8)} ${r.description || ""}`.trim()).join("; ")}`);
  out.push("", "verification");
  if (!a.rounds.length) out.push("  no round recorded");
  for (const r of a.rounds) {
    const who = /self/i.test(String(r.by || "")) ? `self-check${r.deviation ? ` (deviation: ${r.deviation})` : " (no deviation)"}`
      : r.subagent ? `verifier ✓ ${r.subagent.provider} ${String(r.subagent.id).slice(0, 8)}` : "verifier ✗ no subagent ran for it";
    out.push(`  round ${r.round}${r.early ? " (early)" : ""}: ${r.final} — ${who}`);
  }
  if (a.spawns?.unlogged.length) {
    const fam = (m) => (String(m || "?").match(/opus|sonnet|haiku|fable|flash-lite|flash|pro/) || [m || "?"])[0];
    out.push("", `spawns: no \`spawn (<class> → <model>)\` line in LOG.md for ${a.spawns.unlogged.map((x) => `${x.id} (${fam(x.actual)})`).join(", ")}`);
  }
  if (a.spawns?.mismatched.length) {
    out.push(...(a.spawns.unlogged.length ? [] : [""]), "spawns: ran on another model than their spawn line says:");
    for (const m of a.spawns.mismatched) out.push(`  ${m.id}: ${m.actual} — logged ${m.kind} → ${m.want}`);
  }
  if (a.repeats.length) out.push("", `log: repeated entries — ${a.repeats.map((x) => `${x.kind} ${x.id} (${x.at})`).join(", ")}`);
  if (a.lock) out.push("", `lock: gate ${a.lock.gate}${a.lock.gate_was ? ` (was ${a.lock.gate_was})` : ""} · STATE.md gate ${a.lock.state_gate}`);
  out.push("", "checks");
  for (const [k, v] of Object.entries(a.checks)) out.push(`  ${ok(v)} ${k.replace(/_/g, " ")}`);
  out.push("", a.hold.length ? `DONE would be HELD by the stop hook:\n${a.hold.map((h) => `  - ${h}`).join("\n")}` : "DONE would be allowed by the stop hook.");
  return out.join("\n");
}

function main(argv) {
  let a;
  let pos;
  try {
    ({ opts: a, positionals: pos } = parseArgs(argv, { "--json": { name: "json", type: "bool" }, "--all": { name: "all", type: "bool" } }));
  } catch (e) {
    console.error(`audit.mjs: ${e.message}`);
    return 2;
  }
  const dirs = a.all ? findAllStateDirs(pos[0] || process.cwd()) : [findStateDir(pos[0] || process.cwd())].filter(Boolean);
  if (!dirs.length) {
    console.log("no long-run state (.longrun/…/STATE.md) here or above");
    return 1;
  }
  const res = dirs.map(audit);
  if (a.json) console.log(JSON.stringify(a.all ? res : res[0], null, 2));
  else console.log(res.map(human).join("\n\n" + "─".repeat(60) + "\n\n"));
  // only a run that claims DONE is held; one still going simply lists what is left
  return res.some((r) => r.status === "DONE" && r.hold.length) ? 3 : 0;
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
