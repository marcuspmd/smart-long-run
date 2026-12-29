#!/usr/bin/env node
/**
 * The run's plan as stages of steps — what runs in parallel, what runs in sequence, where the run is
 * and what each step actually delivered.
 *
 * Usage:
 *   node plan.mjs [dir]                                   progress: % of steps, current stage, active steps
 *   node plan.mjs [dir] draft [--force] [--parallel N] [--serial "why"]
 *                                                         write PLAN.md from DONE.md (stages from waves.mjs); refused
 *                                                         when no open criterion declares files: unless --serial
 *   node plan.mjs [dir] start T2.1 [T2.2 …] [--by subagent|main|<who>] [--deviation "why"]
 *                                                         prints, for each subagent step, the brief to hand it; a step of a
 *                                                         parallel stage is refused `by: main` unless --deviation says why
 *   node plan.mjs [dir] brief T2.1                        the subagent brief of a step again
 *   node plan.mjs [dir] done T2.1 --summary "what was built" [--files a.ts,b.ts]
 *                          [--verify]            run the step's command criteria first (verify.mjs, cache included);
 *                                                a failure prints it and records nothing (exit 1)
 *                          [--start T2.2,T3.1 | --next]   then start those steps / every ready one, in the same call
 *   node plan.mjs [dir] fail T2.1 --reason "why"
 *   --note "text" on start, done and fail: one more line in that step's LOG entry (no separate log.mjs call).
 *   One call instead of two or three: each call is a request that re-reads the whole context (speed-and-cost.md).
 *   node plan.mjs [dir] report                            "What was done" block for REPORT.md (markdown)
 *   add --json to the progress view for the raw data
 *
 * PLAN.md format (parsed by state.mjs → parsePlan):
 *   ## Stage 2 — Base UI · parallel
 *   > why it is parallel / sequential
 *   - [ ] T2.1 Header with the co-branding (D1) | files: src/components/Header* | by: subagent
 *     - how: concrete steps — files, components, data, edge cases
 *     - check: `pnpm test Header`
 *     - done: 2026-11-27 10:48 — what was built · files: src/components/Header.tsx, …   ← written by `done`
 * Marks: [ ] pending · [~] in progress · [x] done · [!] failed.
 *
 * `start` and `done` keep STATE.md ("In progress", "Next step") and LOG.md current, so the dashboard,
 * status.mjs and the stop hook always show the real step and percentage. `done` without --files lists
 * the files changed since the gate (git) that match the step's `files:`.
 * Node.js 18+, built-in modules only.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { get as cfgGet, projectRoot } from "./config_get.mjs";
import { SCRIPTS_DIR, fmtLocal, isFile, isMain, parseArgs, readText } from "./lib.mjs";
import { PLAN_MARK, parseDone, parsePlan, parseState } from "./state.mjs";
import * as guard from "./guard.mjs";
import { hookPending } from "./hook.mjs";
import { findStateDir } from "./statedir.mjs";
import { budgetCheck, checkpoint, measure, parseTokens } from "./usage.mjs";
import { briefLines, deliver as deliverNotes } from "./inbox.mjs";
import { models, resolveEnvironment } from "./env.mjs";
import { currentSession } from "./session.mjs";
import { mainContextNow } from "./activity.mjs";
import { configuredParallel, globRe, overlaps, schedule } from "./waves.mjs";
import { verify as runVerify } from "./verify.mjs";

/** "- note: …" for a step's LOG entry, or nothing. */
const noteLines = (a) => (a.note?.trim() ? [`- note: ${a.note.trim()}`] : []);

const pt = (d) => /^pt/i.test(String(cfgGet("language", projectRoot(d), null) || ""));

// ---------- progress ----------

/** Where the run is: steps done / total, the current stage, what is running and what comes next. */
/**
 * Steps that can start now: pending (or failed), every criterion they wait for (DONE.md `after:`) delivered,
 * and no file overlap with a step still running — whatever stage they sit in. A stage is a view of the
 * schedule, not a barrier: a step does not wait for the slowest step of the stage before it.
 */
/** The ids (T… steps, D… criteria) a PLAN.md step line waits for with its own `| after: …`. */
function stepAfter(line) {
  const m = String(line || "").match(/\|\s*(?:after|depois)\s*:\s*([^|]*)/i);
  return m ? [...m[1].matchAll(/\b[TD]\d+(?:\.\d+)*\b/g)].map((x) => x[0]) : [];
}

function readLines(f) {
  try {
    return readText(f).split(/\r?\n/);
  } catch {
    return [];
  }
}

export function readySteps(d, plan = parsePlan(d)) {
  let crit = [];
  try {
    crit = parseDone(d);
  } catch {
    crit = [];
  }
  const owner = new Map();
  for (const t of plan.tasks) for (const c of t.criteria) owner.set(c, t);
  const delivered = (id) => {
    const t = owner.get(id);
    if (t) return t.status === "done";
    const c = crit.find((x) => x.id === id);
    return !c || c.status === "passed";
  };
  const running = plan.tasks.filter((t) => t.status === "active");
  const out = [];
  const raw = readLines(path.join(d, "PLAN.md"));
  const taskDone = (id) => {
    const t = plan.tasks.find((x) => x.id === id);
    return !t || t.status === "done";
  };
  for (const t of plan.tasks) {
    if (t.status !== "pending" && t.status !== "failed") continue;
    // an `after:` written on the step line itself: step ids (T…) and/or criterion ids (D…)
    if (!stepAfter(raw[t.line]).every((x) => (x[0] === "T" ? taskDone(x) : delivered(x)))) continue;
    const waits = crit.filter((c) => t.criteria.includes(c.id)).flatMap((c) => c.after).filter((x) => !t.criteria.includes(x));
    if (!waits.every(delivered)) continue;
    // a step that declares no files: may touch anything — it waits until nothing else runs
    const busy = [...running, ...out];
    if (!t.files.length ? busy.length : busy.some((o) => !o.files.length || o.files.some((g) => t.files.some((h) => overlaps(g, h))))) continue;
    out.push(t);
  }
  return out;
}

export function progress(d) {
  const plan = parsePlan(d);
  const tasks = plan.tasks;
  const count = (s) => tasks.filter((t) => t.status === s).length;
  const out = {
    exists: plan.exists,
    template: plan.template,
    total: tasks.length,
    done: count("done"),
    active: count("active"),
    failed: count("failed"),
    pct: tasks.length ? Math.round((count("done") / tasks.length) * 100) : 0,
    stage: null,
    activeTasks: tasks.filter((t) => t.status === "active").map(brief),
    next: [],
    ready: [],
    stages: plan.stages.map((s) => ({
      n: s.n, name: s.name, mode: s.mode, why: s.why,
      total: s.tasks.length, done: s.tasks.filter((t) => t.status === "done").length,
      status: !s.tasks.length ? "empty" : s.tasks.every((t) => t.status === "done") ? "done"
        : s.tasks.some((t) => t.status !== "pending") ? "active" : "pending",
      tasks: s.tasks.map(brief),
    })),
  };
  const real = plan.stages.filter((s) => s.tasks.length);
  const i = real.findIndex((s) => s.tasks.some((t) => t.status !== "done"));
  if (i >= 0) {
    const s = real[i];
    out.stage = { n: s.n, index: i + 1, of: real.length, name: s.name, mode: s.mode };
    const pending = s.tasks.filter((t) => t.status === "pending" || t.status === "failed");
    out.next = (s.mode === "parallel" ? pending : pending.slice(0, 1)).map(brief);
    if (!out.next.length && real[i + 1]) {
      const n = real[i + 1];
      out.next = (n.mode === "parallel" ? n.tasks.filter((t) => t.status === "pending") : n.tasks.slice(0, 1)).map(brief);
    }
  }
  try {
    out.ready = readySteps(d, plan).map(brief);
  } catch {
    out.ready = [];
  }
  return out;
}

function brief(t) {
  return { id: t.id, stage: t.stage, status: t.status, title: t.title, criteria: t.criteria, by: t.by, files: t.files, done: t.done, details: t.details };
}

const short = (s, n = 70) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

/** "steps 9/20 (45%) · stage 3/6 parallel — Features · now: T3.1, T3.2 · next: T3.3". Empty without a plan. */
export function progressLine(p) {
  if (!p?.exists || !p.total) return "";
  const parts = [`steps ${p.done}/${p.total} (${p.pct}%)`];
  if (p.stage) parts.push(`stage ${p.stage.index}/${p.stage.of} ${p.stage.mode}${p.stage.name ? ` — ${short(p.stage.name, 40)}` : ""}`);
  if (p.activeTasks.length) parts.push(`now: ${p.activeTasks.map((t) => t.id + (t.by ? ` (${t.by})` : "")).join(", ")}`);
  const ready = p.ready || [];
  const later = p.next.filter((t) => !ready.some((x) => x.id === t.id));
  if (ready.length) parts.push(`ready now: ${ready.map((t) => t.id).join(", ")}`);
  if (later.length) parts.push(`next: ${later.map((t) => t.id).join(", ")}`);
  if (p.failed) parts.push(`${p.failed} failed`);
  return parts.join(" · ");
}

// ---------- draft ----------

/** PLAN.md text built from the schedule of DONE.md: one step per open criterion, stages in order. */
export function draft(d, { parallel = null } = {}) {
  const P = pt(d);
  // the plan is as wide as the config allows; the machine load is checked again when each stage starts
  const sch = schedule(d, { parallel: parallel ?? configuredParallel(d) });
  const byId = new Map(parseDone(d).map((c) => [c.id, c]));
  const st = parseState(d);
  const L = P
    ? { title: "Plano", strategy: "Estratégia de verificação", stage: "Etapa", par: "paralelo", seq: "sequencial", blocked: "sequencial",
      risks: "Riscos conhecidos", how: "como: <preencher: passos concretos — arquivos a criar/alterar, componentes, dados, casos de borda>",
      ctx: "contexto: <preencher: arquivos para ler antes (o padrão a copiar, o que ele usa) e as interfaces exatas que usa e expõe — assinaturas, tipos, rotas, nomes>",
      check: "verificação", strategyFill: "<preencher: como cada tipo de critério será checado; em código, teste primeiro>",
      riskFill: "<preencher: risco → como detectar cedo>" }
    : { title: "Plan", strategy: "Verification strategy", stage: "Stage", par: "parallel", seq: "sequential", blocked: "sequential",
      risks: "Known risks", how: "how: <fill: concrete steps — files to create/change, components, data, edge cases>",
      ctx: "context: <fill: files to read first (the pattern to copy, what it uses) and the exact interfaces it uses and exposes — signatures, types, routes, names>",
      check: "check", strategyFill: "<fill: how each kind of criterion will be checked; for code, test first>",
      riskFill: "<fill: risk → how we detect it early>" };
  const why = (s, prev) => {
    const deps = s.after.length ? (P ? `depois de ${s.after.join(", ")}` : `after ${s.after.join(", ")}`) : (P ? "não espera nada" : "waits for nothing");
    if (s.mode === "parallel") {
      return P ? `Paralelo: ${s.ids.join(", ")} não dependem entre si e tocam arquivos diferentes (${deps}) — um subagente por passo, todos no mesmo turno.`
        : `Parallel: ${s.ids.join(", ")} do not depend on each other and touch different files (${deps}) — one subagent per step, all in the same turn.`;
    }
    if (s.mode === "blocked") return P ? "Bloqueado: ciclo ou dependência desconhecida em after: — corrija o DONE.md." : "Blocked: a cycle or an unknown id in after: — fix DONE.md.";
    const reason = s.ids.length > 1
      ? (P ? `um de cada vez: ${s.ids.join(" → ")} (dependem um do outro, compartilham arquivos, não declaram files: ou passam do limite de paralelos)` : `one at a time: ${s.ids.join(" → ")} (they depend on each other, share files, declare no files: or exceed the parallel limit)`)
      : (P ? `${s.ids[0]} sozinho` : `${s.ids[0]} alone`);
    return (P ? "Sequencial: " : "Sequential: ") + `${reason}; ${deps}.`;
  };
  const out = [`# ${L.title} — ${st.run || path.basename(d)}`, "",
    `<!-- ${P ? "Gerado por plan.mjs draft a partir do DONE.md (after: / files:). Renomeie as etapas, detalhe cada passo (como / verificação) e divida passos grandes (T2.1, T2.2 …). Marcas: [ ] pendente · [~] em andamento · [x] feito · [!] falhou — use plan.mjs start / done." : "Generated by plan.mjs draft from DONE.md (after: / files:). Rename the stages, detail every step (how / check) and split big steps (T2.1, T2.2 …). Marks: [ ] pending · [~] in progress · [x] done · [!] failed — use plan.mjs start / done."} -->`,
    "", `## ${L.strategy}`, L.strategyFill, ""];
  // a criterion that builds nothing (no files:) and only checks the work of others ("prints 6.21", "exits 2")
  // is not a step of its own: it becomes an extra check of the step that delivers its last dependency
  const order = new Map(sch.stages.flatMap((s) => s.ids).map((id, i) => [id, i]));
  const extra = new Map();
  for (const st of sch.stages) {
    for (const id of [...st.ids]) {
      const c = byId.get(id);
      const host = c.files.length ? null : c.after.filter((x) => order.has(x)).sort((a, b) => order.get(b) - order.get(a))[0];
      if (!host || !byId.get(host).files.length) continue;
      st.ids = st.ids.filter((x) => x !== id);
      extra.set(host, [...(extra.get(host) || []), c]);
    }
  }
  const stages = [];
  for (const st of sch.stages.filter((x) => x.ids.length)) {
    const prev = stages.at(-1);
    if (st.mode !== "parallel" && st.ids.length === 1) st.mode = st.mode === "blocked" ? "blocked" : "sequential";
    if (st.mode === "sequential" && prev?.mode === "sequential") prev.ids.push(...st.ids);
    else stages.push(st);
  }
  stages.forEach((st, i) => { st.n = i + 1; });
  sch.stages = stages;
  const clean = (t) => t.replace(/^\((provisional|provisório|provisorio)\)\s*/i, "").replace(/^\([^)]*\)\s*[—-]?\s*/, "");
  sch.stages.forEach((s, i) => {
    const mode = s.mode === "parallel" ? L.par : s.mode === "blocked" ? L.blocked : L.seq;
    out.push(`## ${L.stage} ${s.n} — ${s.ids.join(s.mode === "parallel" ? " + " : " → ")} · ${mode}`, `> ${why(s, i)}`);
    s.ids.forEach((id, k) => {
      const c = byId.get(id);
      const more = extra.get(id) || [];
      const ids = [id, ...more.map((x) => x.id)].join(", ");
      const fields = [c.files.length ? ` | files: ${c.files.join(", ")}` : "", ` | by: ${s.mode === "parallel" ? "subagent" : "main"}`].join("");
      out.push(`- [ ] T${s.n}.${k + 1} ${short(clean(c.text), 110)} (${ids})${fields}`, `  - ${L.ctx}`, `  - ${L.how}`, `  - ${L.check}: ${c.verify || "—"}`);
      for (const x of more) out.push(`  - ${L.check} (${x.id}): ${x.verify || "—"} — ${short(clean(x.text), 90)}`);
    });
    out.push("");
  });
  out.push(`## ${L.risks}`, `- ${L.riskFill}`, "");
  return { text: out.join("\n"), schedule: sch };
}

// ---------- attempts (phase 3 and verification) ----------

/** attempts + 1 on each criterion in DONE.md; Map id → the new count. */
export function countFailedAttempts(d, ids) {
  const f = path.join(d, "DONE.md");
  const out = new Map();
  if (!ids.length || !isFile(f)) return out;
  const want = new Set(ids);
  const lines = readText(f).split("\n").map((line) => {
    const m = line.match(/^\s*-\s*\[[ xX!?]\]\s*(D\d+)\b/);
    if (!m || !want.has(m[1])) return line;
    return line.replace(/(\|\s*(?:attempts|tentativas)\s*:\s*)(\d+)(\s*)$/i, (_, a, n, e) => {
      out.set(m[1], +n + 1);
      return `${a}${+n + 1}${e}`;
    });
  });
  fs.writeFileSync(f, lines.join("\n"), "utf8");
  return out;
}

/** What to do once a criterion has failed often: at limits.max_failures_per_criterion change approach, at twice it set it aside. */
export function attemptAdvice(d, counts) {
  const max = parseInt(String(cfgGet("limits.max_failures_per_criterion", projectRoot(d), 3) ?? 3), 10) || 3;
  const out = [];
  for (const [id, n] of counts) {
    if (n >= 2 * max) {
      out.push(`⛔ ${id} has failed ${n} times (your checks and verifier rounds): stop. Mark it [?] in DONE.md with what was tried, ` +
        "finish every criterion that does not depend on it, and report it first (final status PARTIAL).");
    } else if (n >= max) {
      out.push(`⚠ ${id} has failed ${n} times (your checks and verifier rounds): log "CHANGE OF APPROACH" — what was tried, why it fails, ` +
        "the new strategy — and delegate its work with models.complex from now on.");
    }
  }
  return out;
}

// ---------- editing PLAN.md / STATE.md / LOG.md ----------

function appendLog(d, title, body = "") {
  const f = path.join(d, "LOG.md");
  if (!isFile(f)) return;
  fs.appendFileSync(f, `\n## ${fmtLocal()} — ${title}\n${body ? body + "\n" : ""}`, "utf8");
}

/** Replace the body of "## <name>" sections in STATE.md (case-insensitive), add them when missing, bump `updated:`. */
export function setStateSections(d, sections, keys = {}) {
  const f = path.join(d, "STATE.md");
  if (!isFile(f)) return;
  const lines = readText(f).split(/\r?\n/);
  for (const [k, v] of Object.entries(keys)) {
    const i = lines.findIndex((l) => new RegExp(`^\\s*${k}\\s*:`).test(l));
    if (i >= 0) lines[i] = lines[i].replace(/^(\s*[a-z_]+\s*:\s*)([^#]*?)(\s*(?:#.*)?)$/i, (_, a, _b, c) => `${a}${v}${c ? (c.startsWith(" ") ? c : " " + c) : ""}`);
  }
  for (const [name, body] of Object.entries(sections)) {
    const aliases = name === "In progress" ? ["in progress", "em andamento"] : ["next step", "próximo passo", "proximo passo"];
    const i = lines.findIndex((l) => l.startsWith("## ") && aliases.includes(l.slice(3).trim().toLowerCase()));
    if (i < 0) {
      lines.push("", `## ${name}`, body);
      continue;
    }
    let j = i + 1;
    while (j < lines.length && !lines[j].startsWith("## ")) j++;
    lines.splice(i + 1, j - i - 1, body, "");
  }
  fs.writeFileSync(f, lines.join("\n").replace(/\n{3,}/g, "\n\n").replace(/\n*$/, "\n"), "utf8");
}

/**
 * STATE.md phase: <phase>, snapshotted for usage at once. Without the snapshot the phase change is only seen
 * at the end of the turn (stop hook): in billing-e2e-realistic the whole execution ran in one turn and the
 * report put 28 min of execution under "plan".
 */
function setPhase(d, phase) {
  setStateSections(d, {}, { phase });
  try {
    checkpoint(d);
  } catch {
    /* usage is a report, never a reason to fail the step */
  }
}

/** "3 stage(s), 1 parallel" + one line per stage, from PLAN.md as it is now. */
function planShape(plan) {
  const stages = plan.stages.filter((s) => s.tasks.length);
  const par = stages.filter((s) => s.mode === "parallel");
  return {
    head: `${stages.length} stage(s), ${par.length} parallel, ${plan.tasks.length} step(s)`,
    body: stages.map((s) => `- stage ${s.n}${s.name ? ` ${s.name}` : ""} (${s.mode}): ${s.tasks.map((t) => t.id).join(s.mode === "parallel" ? " + " : " → ")}`).join("\n"),
  };
}

/** "45s", "12m", "1h05" */
const took = (ms) => {
  const sec = Math.max(0, Math.round(ms / 1000));
  return sec >= 3600 ? `${Math.floor(sec / 3600)}h${String(Math.floor((sec % 3600) / 60)).padStart(2, "0")}` : sec >= 60 ? `${Math.round(sec / 60)}m` : `${sec}s`;
};

export const DEFAULT_HANDOFF_CONTEXT = "150k";

/**
 * A step the main session runs itself adds all its output (tests, builds, reads) to a context every later request
 * re-reads. Past `limits.handoff_context` (default 150k; "none" = off) a step that runs alone goes to a subagent:
 * it starts from a smaller context and the main session keeps only its summary. It was a warning once, and runs
 * kept going past it (167k → 349k, then compacted). Returns { ctx, limit } in "152k" form, or null.
 */
export function overHandoff(d, { now = null } = {}) {
  const lim = parseTokens(cfgGet("limits.handoff_context", projectRoot(d), null) ?? DEFAULT_HANDOFF_CONTEXT);
  if (!lim) return null;
  let ctx = now;
  if (ctx === null) {
    try {
      ctx = mainContextNow(d)?.now ?? null;
    } catch {
      ctx = null;
    }
  }
  if (!ctx || ctx < lim) return null;
  const k = (n) => `${Math.round(n / 1000)}k`;
  return { ctx: k(ctx), limit: k(lim) };
}

const HANDOFF = ".plan-handoff.json";
/** Steps handed to a subagent because of the context: `done` requires the subagent. */
function handoffs(d, upd = null) {
  const f = path.join(d, HANDOFF);
  let o = {};
  try {
    o = JSON.parse(readText(f));
  } catch {
    o = {};
  }
  if (upd) fs.writeFileSync(f, JSON.stringify({ ...o, ...upd }), "utf8");
  return upd ? { ...o, ...upd } : o;
}

const STARTS = ".plan-starts.json";
/** When `plan.mjs start` last started each step (ms), read-only. */
export const stepStarts = (d) => starts(d);

/** A `by: subagent` step with a `spawn (` entry in LOG.md naming it since it started: a subagent really did it fast. */
function spawnedFor(d, t, since) {
  if (!/subagent/i.test(t.by || "") || !since) return false;
  const floor = new Date(since);
  floor.setSeconds(0, 0);
  floor.setMinutes(floor.getMinutes() - 1); // log stamps are minute-precise: a spawn logged just before `start` still counts
  const idRe = new RegExp(`\\b${t.id.replace(/\./g, "\\.")}(?!\\d|\\.\\d)`);
  for (const m of readText(path.join(d, "LOG.md")).split(/^(?=## )/m)) {
    const h = m.match(/^## (\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d) — ([^\n]*)/);
    if (!h || !/\bspawn \(/.test(h[6])) continue;
    if (new Date(+h[1], +h[2] - 1, +h[3], +h[4], +h[5]) < floor) continue;
    if (idRe.test(m)) return true;
  }
  return false;
}

function starts(d, upd = null) {
  const f = path.join(d, STARTS);
  let o = {};
  try {
    o = JSON.parse(readText(f));
  } catch {
    o = {};
  }
  if (upd) fs.writeFileSync(f, JSON.stringify({ ...o, ...upd }), "utf8");
  return o;
}

/** Files changed (git, since the gate) and touched after `sinceMs`. */
function touchedSince(d, changed, sinceMs) {
  const root = projectRoot(d);
  return changed.filter((f) => {
    try {
      return fs.statSync(path.join(root, f.path)).mtimeMs >= sinceMs - 1000;
    } catch {
      return f.status === "D";
    }
  });
}

/** A file outside the declared ones still belongs to the step when its name shares a stem with them (tests). */
function stem(f, t) {
  const base = (x) => path.basename(x).replace(/\.[^.]*$/, "").replace(/^test_|_test$|\.(spec|test)$/g, "").toLowerCase();
  const names = t.files.map((g) => base(g.replace(/[*?{].*$/, ""))).filter((x) => x.length > 2);
  return names.some((n) => base(f).includes(n));
}

function editTask(d, id, fn) {
  const f = path.join(d, "PLAN.md");
  const plan = parsePlan(d);
  const t = plan.tasks.find((x) => x.id === id);
  if (!t) throw new Error(`no step ${id} in PLAN.md`);
  const lines = readText(f).split(/\r?\n/);
  let end = t.line + 1;
  while (end < lines.length && /^\s{2,}\S/.test(lines[end])) end++;
  const block = fn(lines.slice(t.line, end), t);
  lines.splice(t.line, end - t.line, ...block);
  fs.writeFileSync(f, lines.join("\n"), "utf8");
  return t;
}

function setMark(line, status, by) {
  let l = line.replace(/^(\s*-\s*\[)[ xX~!](\])/, `$1${PLAN_MARK[status]}$2`);
  if (by) l = /\s\|\s*(by|por)\s*:/i.test(l) ? l.replace(/(\s\|\s*(?:by|por)\s*:\s*)[^|]*?(?=\s*\||\s*$)/i, `$1${by}`) : `${l} | by: ${by}`;
  return l;
}

/** Marks the pending steps among `ids` as started (`[~]`, by: `by`, start time recorded); active/done ones are left alone. Returns the ids marked. */
export function markStarted(d, ids, by = "subagent") {
  const plan = parsePlan(d);
  // the post_plan review comes before the first step: a spawn must not skip what `plan.mjs start` enforces
  if (plan.tasks.every((t) => t.status === "pending") && hookPending(d, "post_plan")) return [];
  const marked = [];
  for (const id of ids) {
    const t = plan.tasks.find((x) => x.id === id);
    if (!t || t.status !== "pending") continue;
    editTask(d, id, (block) => [setMark(block[0], "active", by), ...block.slice(1)]);
    marked.push(id);
  }
  if (marked.length) {
    starts(d, Object.fromEntries(marked.map((id) => [id, Date.now()])));
    try {
      syncState(d);
    } catch { /* STATE.md follows at the next plan.mjs call */ }
  }
  return marked;
}

/** "- verified: D1 PASS 21:45" per criterion of the step with an evidence record after the step started. */
function verifiedLines(d, t, since) {
  try {
    const ev = guard.latestEvidence(d);
    const out = [];
    for (const id of t.criteria || []) {
      const e = ev.get(id);
      const at = e && Date.parse(e.at);
      if (!e || !at || (since && at < Math.floor(since / 1000) * 1000)) continue;
      const hm = new Date(at).toTimeString().slice(0, 5);
      out.push(`- verified: ${id} ${e.exit === 0 ? "PASS" : `FAIL exit ${e.exit}`} ${hm}`);
    }
    return out;
  } catch {
    return [];
  }
}

/** Keep STATE.md's "In progress" / "Next step" on the plan's real position. */
function syncState(d) {
  const p = progress(d);
  const P = pt(d);
  const line = (t) => `${t.id} ${short(t.title, 90)}${t.by ? ` (${t.by})` : ""}`;
  const head = p.stage ? `${P ? "Etapa" : "Stage"} ${p.stage.index}/${p.stage.of} (${p.stage.mode}) · ${p.done}/${p.total} ${P ? "passos" : "steps"} (${p.pct}%)` : `${P ? "passos" : "steps"} ${p.done}/${p.total} (${p.pct}%)`;
  const now = p.activeTasks.length ? [head, ...p.activeTasks.map((t) => `- ${line(t)}`)].join("\n") : `${head}\n- ${P ? "nenhum passo em andamento" : "no step running"}`;
  const extra = p.ready.filter((t) => !p.next.some((x) => x.id === t.id));
  const readyNote = extra.length ? `\n${P ? "Prontos agora também (dependências feitas — não espere o resto da etapa)" : "Ready now too (dependencies done — do not wait for the rest of the stage)"}:\n${extra.map((t) => `- ${line(t)}`).join("\n")}` : "";
  const next = (p.next.length
    ? p.next.map((t) => `- ${line(t)}`).join("\n") + (p.next.length > 1 ? `\n${P ? "(em paralelo: um subagente por passo, no mesmo turno)" : "(in parallel: one subagent per step, same turn)"}` : "")
    : (P ? "- todos os passos feitos: fase 4 (verificação) — verify.mjs, verificador independente, guard.mjs check" : "- every step done: phase 4 (verification) — verify.mjs, independent verifier, guard.mjs check")) + readyNote;
  setStateSections(d, { "In progress": now, "Next step": next }, { updated: fmtLocal() });
  return p;
}

// ---------- changed files (git, since the gate) ----------

/**
 * The project's quick check of a finished step (config `commands.step_check`, usually the formatter): null when it
 * passes or is not set. `{files}` = the step's existing files, quoted; with it and no file there is nothing to check.
 * From the gia run: every subagent reported "ruff clean" and the format check then failed three times in verification.
 */
function stepCheck(d, files) {
  const root = projectRoot(d);
  let cmd = String(cfgGet("commands.step_check", root, "") || "").trim();
  if (!cmd) return null;
  if (cmd.includes("{files}")) {
    const here = files.filter((f) => isFile(path.join(root, f))).map((f) => `'${f.replace(/'/g, `'\\''`)}'`);
    if (!here.length) return null;
    cmd = cmd.replaceAll("{files}", () => here.join(" "));
  }
  const r = spawnSync(cmd, { shell: true, cwd: root, encoding: "utf8", timeout: 300_000, maxBuffer: 16 * 1024 * 1024 });
  if (r.status === 0) return null;
  return { cmd, exit: r.status ?? 1, tail: `${r.stdout || ""}${r.stderr || ""}`.trim().split("\n").slice(-15).join("\n") };
}

function git(root, args) {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return r.status === 0 ? r.stdout : null;
}

/** Files changed since the gate: [{path, status: A|M|D, added, deleted}] (git only; [] otherwise). */
export function changedFiles(d) {
  const root = projectRoot(d);
  let head = null;
  let before = {}; // files already changed at the gate → their content then (guard.mjs seal)
  try {
    const b = JSON.parse(readText(path.join(d, "contract.lock.json"))).baseline || {};
    head = b.head || null;
    before = b.before || {};
  } catch {
    head = null;
  }
  if (!head) head = git(root, ["rev-parse", "--verify", "HEAD"])?.trim() || null;
  if (!head) return walkChanged(d, root);
  const real = (x) => {
    try {
      return fs.realpathSync(x);
    } catch {
      return path.resolve(x);
    }
  };
  const stateRel = path.relative(real(root), real(d)).split(path.sep)[0] || ".longrun";
  const out = new Map();
  for (const l of (git(root, ["diff", "--name-status", "--relative", "--no-renames", head]) || "").split("\n")) {
    const m = l.match(/^([AMD])\t(.+)$/);
    if (m) out.set(m[2], { path: m[2], status: m[1], added: 0, deleted: 0 });
  }
  for (const l of (git(root, ["diff", "--numstat", "--relative", "--no-renames", head]) || "").split("\n")) {
    const m = l.match(/^(\d+|-)\t(\d+|-)\t(.+)$/);
    if (m && out.has(m[3])) Object.assign(out.get(m[3]), { added: +m[1] || 0, deleted: +m[2] || 0 });
  }
  for (const p of (git(root, ["ls-files", "-o", "--exclude-standard"]) || "").split("\n").filter(Boolean)) {
    let n = 0;
    try {
      const st = fs.statSync(path.join(root, p));
      if (st.size < 2_000_000) n = readText(path.join(root, p)).split("\n").length;
    } catch {
      n = 0;
    }
    out.set(p, { path: p, status: "A", added: n, deleted: 0 });
  }
  // a file as it was at the gate is not this run's work (an earlier run left it uncommitted)
  const untouched = (f) => {
    if (!(f.path in before)) return false;
    let now = null;
    try {
      now = createHash("sha256").update(fs.readFileSync(path.join(root, f.path))).digest("hex").slice(0, 16); // guard.mjs fileSha
    } catch {
      now = null;
    }
    return now === before[f.path];
  };
  const SKILL_DIRS = [".agents/skills/", ".claude/skills/", ".codex/skills/", ".gemini/skills/"]; // vendored skill, not this run's work
  return [...out.values()].filter((f) => !f.path.startsWith(stateRel + "/") && !SKILL_DIRS.some((x) => f.path.startsWith(x)) && !untouched(f)).sort((a, b) => a.path.localeCompare(b.path));
}

const IGNORE = new Set([".git", "node_modules", "vendor", ".venv", "venv", "dist", "build", "target", ".next", "__pycache__", ".longrun", ".ai", ".claude", ".agents", ".gemini", ".codex"]);

/** No git: the project's files modified since the run started (mtime), as "M" with their line count. */
function walkChanged(d, root) {
  const st = parseState(d);
  const t0 = Date.parse(String(st.started || "").replace(" ", "T")) || 0;
  const out = [];
  const walk = (dir, depth) => {
    if (depth > 8 || out.length > 2000) return;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (IGNORE.has(e.name)) continue;
      const f = path.join(dir, e.name);
      if (e.isDirectory()) walk(f, depth + 1);
      else if (e.isFile()) {
        try {
          const s = fs.statSync(f);
          if (s.mtimeMs >= t0 && s.size < 2_000_000) {
            out.push({ path: path.relative(root, f).split(path.sep).join("/"), status: "M", added: readText(f).split("\n").length, deleted: 0 });
          }
        } catch {
          /* unreadable: skip */
        }
      }
    }
  };
  if (t0) walk(root, 0);
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

const matching = (files, globs) => {
  const res = globs.map(globRe);
  return files.filter((f) => res.some((r) => r.test(f.path)));
};

// ---------- report ----------

/** Markdown "What was done" block: every stage and step with what it delivered, then the files changed. */
export function reportMarkdown(d) {
  const P = pt(d);
  const p = progress(d);
  const files = changedFiles(d);
  const esc = (s) => String(s || "").replace(/\|/g, "\\|");
  const out = [P ? "## O que foi feito" : "## What was done", ""];
  if (!p.exists || !p.total) out.push(P ? "_Sem PLAN.md com passos._" : "_No PLAN.md with steps._", "");
  else {
    const par = p.stages.filter((s) => s.mode === "parallel").length;
    out.push(`${P ? "Passos" : "Steps"}: ${p.done}/${p.total} (${p.pct}%) · ${p.stages.filter((s) => s.total && !(s.n === 0 && !s.name)).length} ${P ? "etapas" : "stages"} (${par} ${P ? "em paralelo" : "parallel"})`, "");
    for (const s of p.stages.filter((x) => x.total)) {
      out.push(s.n === 0 && !s.name ? `### ${P ? "Passos fora de uma etapa reconhecida" : "Steps outside a recognized stage"}` : `### ${P ? "Etapa" : "Stage"} ${s.n} — ${s.name || "—"} · ${s.mode}`, "",
        `| ${P ? "Passo" : "Step"} | ${P ? "Critérios" : "Criteria"} | ${P ? "Por" : "By"} | ${P ? "O que foi entregue" : "What was delivered"} |`, "|---|---|---|---|");
      for (const t of s.tasks) {
        const mark = { done: "✅", active: "⏳", failed: "❌", pending: "⬜" }[t.status];
        out.push(`| ${mark} ${t.id} ${esc(short(t.title, 80))} | ${t.criteria.join(", ") || "—"} | ${esc(t.by || "—")} | ${esc(t.done || (P ? "(não registrado)" : "(not recorded)"))} |`);
      }
      out.push("");
    }
  }
  out.push(P ? "### Arquivos alterados desde o gate (git)" : "### Files changed since the gate (git)", "");
  if (!files.length) out.push(P ? "_Nenhum (ou sem git)._" : "_None (or no git)._");
  else {
    const add = files.reduce((n, f) => n + f.added, 0);
    const del = files.reduce((n, f) => n + f.deleted, 0);
    out.push(`${files.length} ${P ? "arquivo(s)" : "file(s)"} · +${add} / −${del}`, "");
    for (const f of files.slice(0, 80)) out.push(`- \`${f.status}\` ${f.path} (+${f.added}/−${f.deleted})`);
    if (files.length > 80) out.push(`- … ${files.length - 80} ${P ? "mais" : "more"}`);
  }
  return out.join("\n") + "\n";
}

/** A step that runs beside others: its stage is parallel, or DONE.md lets its criteria run in parallel (what `start` uses). */
export function parallelStep(d, t, plan = parsePlan(d)) {
  const stage = plan.stages.find((s) => s.n === t.stage);
  return (stage?.mode === "parallel" && stage.tasks.length > 1) || inParallelGroup(d, t);
}

/** Whether DONE.md (files: / after:) lets this step's criteria run alongside another open step's. */
export function inParallelGroup(d, t) {
  try {
    const plan = parsePlan(d);
    const groups = schedule(d, { parallel: configuredParallel(d), all: true }).stages.filter((st) => st.mode === "parallel");
    return groups.some((g) => t.criteria.some((c) => g.ids.includes(c)) &&
      plan.tasks.some((o) => o.id !== t.id && o.criteria.some((c) => g.ids.includes(c) && !t.criteria.includes(c))));
  } catch {
    return false;
  }
}

// ---------- subagent brief ----------

/** The user's dashboard notes for a brief (inbox.mjs); never breaks the brief. */
function safeNotes(d) {
  try {
    return briefLines(d);
  } catch {
    return [];
  }
}

/** Print the dashboard notes this session has not received yet (inbox.mjs) — the path every agent has. */
function printNotes(d) {
  try {
    const text = deliverNotes(d, currentSession()?.id || null, "plan");
    if (text) console.log("\n" + text + "\n");
  } catch {
    /* notes are additive: never break a step */
  }
}

/** ` · model: "<models.implement>"` for the brief header ("" when unknown: the brief never breaks on it). */
function briefModel(d) {
  try {
    const root = projectRoot(d);
    const m = models(root, resolveEnvironment(root)[0]).implement?.pass;
    return m && m !== "inherit" && m !== "(omit model)" ? ` · model: "${m}"` : "";
  } catch {
    return "";
  }
}

/** The prompt to hand a subagent for one step: what to build, the only files it may touch, how it is checked. */
export function subagentBrief(d, t) {
  const crit = parseDone(d).filter((c) => t.criteria.includes(c.id));
  const spec = isFile(path.join(d, "SPEC.md")) ? readText(path.join(d, "SPEC.md")) : "";
  const reqIds = [...new Set(crit.flatMap((c) => [...c.text.matchAll(/\bR\d+\b/g)].map((m) => m[0])))];
  const reqs = spec.split(/\r?\n/).filter((l) => reqIds.some((r) => new RegExp(`\\b${r}\\b`).test(l)) && /^\s*[-*]/.test(l));
  const checks = crit.map((c) => c.command).filter(Boolean);
  return [
    `----- brief ${t.id} (subagent, class implement${briefModel(d)} · name it "${t.id} ${short(t.title, 40)}") -----`,
    `You implement ONE step of a larger run, in parallel with other subagents working on other files of the same checkout.`,
    `Step ${t.id}: ${t.title}`,
    ...(t.details.length ? ["Plan for this step:", ...t.details.map((x) => `  - ${x}`)] : []),
    ...(reqs.length ? ["Requirements:", ...reqs.map((x) => `  ${x.trim()}`)] : []),
    "Done criteria it must meet:", ...crit.map((c) => `  - ${c.id}: ${c.text}  (verify: ${c.verify})`),
    `Files you may create or change — ONLY these: ${t.files.length ? t.files.join(", ") : "(none declared: ask the main session before touching anything)"}`,
    "Anything else you need changed (shared wiring, a barrel/index, another module): do not edit it — say it in your answer.",
    ...(t.details.some((x) => /^(context|contexto)\s*:/i.test(x))
      ? ["The main session already explored the code: start from the files and interfaces under `context:` and do not survey the rest of the repo — open anything else only when the step cannot be done without it."]
      : []),
    "Work test-first: write the failing test, implement, make it pass. Follow the project's conventions.",
    ...safeNotes(d),
    `Run only your own check${checks.length ? `: ${checks.map((x) => `\`${x}\``).join(", ")}` : ""} — no full suite, build or install.`,
    "Answer with: what you built (behaviour, functions/components), the files you created or changed, and the output of your check.",
    `----- end brief ${t.id} -----`,
  ].join("\n");
}

// a deviation from the plan's parallelism is accepted only when subagents cannot be used here — never because
// the work looks small or a subagent seems to cost more: the user asked for it to run in parallel
const VALID_REASON = /no (subagent|agent|spawn|delegation)|without (a )?(subagent|spawn)|cannot (spawn|launch|start|use)|can't (spawn|launch|use)|unavailable|not available|disabled|not allowed|denied|n[aã]o (h[aá]|tem|existe|consigo|consegue|pode|est[aá] dispon)[^.;]{0,40}(subagente|agente|spawn|ferramenta)|sem (a )?(ferramenta|subagente|suporte)|indispon[ií]vel|bloquead|permiss[aã]o negada|spawn (failed|falhou)|subagent (failed|crashed|error)|subagente (falhou|caiu|deu erro)/i;
const WEAK = (why) => !VALID_REASON.test(String(why || ""));

/** "deviation: …" entries of LOG.md: [{text, why, valid}]. */
export function deviations(d) {
  const f = path.join(d, "LOG.md");
  if (!isFile(f)) return [];
  const out = [];
  const lines = readText(f).split(/\r?\n/);
  lines.forEach((l, i) => {
    // a record: a heading titled "deviation…" ("## <date> — deviation: …") or a "- deviation: …" item; a sentence
    // that only mentions the word ("status PARTIAL: the hook rejected a deviation") is not one
    if (!/^##\s(?:[^—]*—\s*)?(deviation|desvio)\b/i.test(l) && !/^\s*-?\s*(deviation|desvio)\s*(\([^)]*\))?\s*:/i.test(l)) return;
    const body = [l, ...lines.slice(i + 1, i + 4).filter((x) => !/^##\s/.test(x))].join("\n");
    const why = (body.match(/why:\s*(.*)/i) || body.match(/(?:deviation|desvio)\s*:?\s*(.*)/i) || [])[1] || "";
    out.push({ text: body, why: why.trim(), valid: !!why.trim() && !WEAK(why) });
  });
  return out;
}

export const validReason = (why) => !!String(why || "").trim() && !WEAK(why);

// ---------- who really did it: subagents seen in the transcripts ----------

const SLACK_MS = 10_000; // clock and write delays between `plan.mjs start` and the subagent's first transcript line

/** Every recorded verification round (rounds.jsonl), oldest first — read here to keep plan.mjs free of verification.mjs. */
function roundsOf(d) {
  try {
    return readText(path.join(d, "verification", "rounds.jsonl")).split("\n").filter(Boolean).map((l) => JSON.parse(l));
  } catch {
    return [];
  }
}

/** The transcripts of the run were read, so "no subagent" there is a fact, not a gap in the data. */
export const transcriptsReadable = (u) => !!u && Array.isArray(u.subagents) && (u.source === "transcripts" || u.tokens != null);

/**
 * Match the subagents that ran (usage.measure().subagents, with start/end in ms) to what claims one:
 * the steps recorded `by: subagent` (from the time `plan.mjs start` marked them) and the verification rounds
 * recorded by an independent verifier (from the time `verification.mjs scope` opened them). A subagent whose
 * description names the step (or "verif…" for a round) is preferred; otherwise the earliest free one that started
 * after the claim. A subagent without timestamps (older data) matches any claim. Each subagent counts once.
 * Returns { steps: Map<id, run|null>, rounds: Map<round, run|null> }.
 */
export function attribute(d, u, { plan = parsePlan(d), rounds = roundsOf(d), startsAt = starts(d) } = {}) {
  const runs = (u?.subagents || []).map((r, i) => ({ ...r, key: i })).sort((a, b) => (a.start ?? 0) - (b.start ?? 0));
  const used = new Set();
  const label = (r) => `${r.description || ""} ${r.type || ""}`;
  const VERIF = /verif/i;
  const take = (since, until, name, avoid = null) => {
    const fits = (r) => !used.has(r.key) && (r.start == null || since == null || r.start >= since - SLACK_MS) &&
      (r.start == null || until == null || r.start <= until + SLACK_MS);
    const pick = runs.find((r) => fits(r) && name && name.test(label(r))) ||
      runs.find((r) => fits(r) && !(avoid && avoid.test(label(r))));
    if (pick) used.add(pick.key);
    return pick || null;
  };
  const steps = new Map();
  const claims = plan.tasks.filter((t) => /subagent/i.test(t.by || "") && t.status !== "pending")
    .sort((a, b) => (startsAt[a.id] ?? 0) - (startsAt[b.id] ?? 0));
  // first the subagents that name their step, then the earliest free one for the rest — never one described as
  // a verifier (an early round may run beside the next stage) or one that names another step
  const idRe = (id) => new RegExp(`\\b${id.replace(/\./g, "\\.")}\\b`);
  for (const t of claims) {
    const named = runs.find((r) => !used.has(r.key) && idRe(t.id).test(label(r)) &&
      (r.start == null || startsAt[t.id] == null || r.start >= startsAt[t.id] - SLACK_MS));
    if (named) {
      used.add(named.key);
      steps.set(t.id, named);
    }
  }
  const others = new RegExp(`${VERIF.source}|${claims.map((t) => idRe(t.id).source).join("|") || "$^"}`, "i");
  for (const t of claims) if (!steps.has(t.id)) steps.set(t.id, take(startsAt[t.id] ?? null, null, null, others));
  const out = new Map();
  // a regular round opened without `scope` starts after the last step did: an explorer from the planning is not its verifier
  const lastStart = Math.max(0, ...Object.values(startsAt).filter(Number.isFinite)) || null;
  let prev = null;
  for (const r of rounds) {
    const at = Date.parse(r.at) || null;
    const floor = Date.parse(r.started || "") || prev || (r.early ? null : lastStart);
    if (!/self/i.test(String(r.by || ""))) out.set(r.round, take(floor, at, VERIF));
    prev = at;
  }
  return { steps, rounds: out };
}

/** The agent can start subagents here: its spawn tool is known, or this run's transcripts already show one. */
export function canSpawn(provider, u = null) {
  return SUBAGENT_PROVIDERS.has(provider) || (Array.isArray(u?.subagents) && u.subagents.length > 0);
}

// ---------- closing gaps ----------

// the agents with a spawn tool (Agent, invoke_subagent, spawn_agent — Codex: with multi_agent on, else a deviation
// says so); Gemini CLI and the others count once a subagent shows up in the run's transcripts
const SUBAGENT_PROVIDERS = new Set(["claude", "antigravity", "codex"]);

/**
 * What still stands between the run and an honest DONE, beyond the criteria and the integrity check:
 * the plan was not executed step by step (steps open, `done:` summaries missing, `<fill…>` left), the
 * report does not say what was built, or the transcripts show no subagent although a parallel stage or
 * an "independent verifier" round claims one. `u` = usage.measure() (null: the subagent checks are
 * skipped), `provider` = the session's agent ("claude" | "antigravity" | "codex" | …).
 */
export function closingGaps(d, { u = null, provider = null } = {}) {
  const gaps = [];
  const plan = parsePlan(d);
  const work = parseDone(d).filter((c) => !/nothing broken|nada quebrado/i.test(c.section));
  if (work.length >= 2 && (!plan.exists || plan.template || !plan.tasks.length)) {
    gaps.push("PLAN.md has no steps — run `plan.mjs draft`, detail it and record each step with `plan.mjs start` / `done`");
  } else if (plan.tasks.length) {
    const open = plan.tasks.filter((t) => t.status !== "done");
    if (open.length) gaps.push(`PLAN.md: ${open.length}/${plan.tasks.length} step(s) not done (${open.slice(0, 8).map((t) => t.id).join(", ")}) — \`plan.mjs done <id> --summary "what was built"\`, or \`plan.mjs fail <id> --reason\` and an honest status`);
    const silent = plan.tasks.filter((t) => t.status === "done" && !t.done);
    if (silent.length) gaps.push(`steps marked done without a record of what they delivered: ${silent.slice(0, 8).map((t) => t.id).join(", ")} — use \`plan.mjs done <id> --summary\``);
    const fileless = plan.tasks.filter((t) => t.status === "done" && t.done && !/·\s*(files|arquivos):/i.test(t.done));
    if (fileless.length && fileless.length === plan.tasks.filter((t) => t.status === "done").length && changedFiles(d).length) {
      gaps.push(`no finished step names the files it built (${fileless.slice(0, 8).map((t) => t.id).join(", ")}) although files changed — re-run \`plan.mjs done <id> --summary "…" --files a,b\``);
    }
    const vague = plan.tasks.filter((t) => t.placeholder);
    if (vague.length) gaps.push(`PLAN.md still has <fill…> placeholders in ${vague.slice(0, 8).map((t) => t.id).join(", ")} — write how each step was done`);
    const loose = readText(path.join(d, "PLAN.md")).replace(/<!--[\s\S]*?-->/g, "").match(/<(?:fill|preencher)[^>]*>/gi) || [];
    if (!vague.length && loose.length) gaps.push(`PLAN.md still has ${loose.length} <fill…> placeholder(s) (verification strategy / risks) — fill them in`);
  }
  // criteria the contract lets run in parallel (DONE.md files: / after:) that the main session did itself —
  // judged against the schedule of DONE.md, not against the stage labels the plan ended up with
  if (!provider || SUBAGENT_PROVIDERS.has(provider)) {
    let groups = [];
    try {
      groups = schedule(d, { parallel: configuredParallel(d), all: true }).stages.filter((st) => st.mode === "parallel");
    } catch {
      groups = [];
    }
    const devs = deviations(d);
    for (const g of groups) {
      const inline = plan.tasks.filter((t) => t.status === "done" && /^main/i.test(t.by || "main") && t.criteria.some((c) => g.ids.includes(c)));
      const covered = new Set(inline.flatMap((t) => t.criteria.filter((c) => g.ids.includes(c))));
      const excused = devs.some((x) => x.valid && (inline.some((t) => x.text.includes(t.id)) || g.ids.some((id) => new RegExp(`\\b${id}\\b`).test(x.text))));
      if (covered.size >= 2 && !excused) {
        gaps.push(`${[...covered].join(", ")} can run in parallel (DONE.md: independent, disjoint files:) but the main session did them (${inline.map((t) => t.id).join(", ")}) — ` +
          "run them as subagents launched together (plan.mjs start prints the briefs); \"small\" or \"overhead\" is not a reason to skip it");
      }
    }
    // only the deviations about who runs the work count here; "Deviation: the script now takes a name" is about the code
    // only a deviation that excuses something is judged: a parallel step done in the main session, or a self-check
    const excuses = (x) => /self-check|autoverifica|verification round|rodada de verifica/i.test(x.text) ||
      (x.text.match(/\bT\d+(?:\.\d+)+\b/g) || []).some((id) => {
        const t = plan.tasks.find((y) => y.id === id);
        return t && parallelStep(d, t, plan);
      }) || /\bstages? \d+ — .*\bmain session\b/i.test(x.text) && !/\bT\d+(?:\.\d+)+\b/.test(x.text);
    const weak = devs.filter((x) => !x.valid && excuses(x));
    if (weak.length) gaps.push(`deviation(s) with a reason that does not justify skipping subagents: ${weak.map((x) => `"${short(x.why, 60)}"`).join("; ")}`);
  }
  const rf = path.join(d, "REPORT.md");
  const report = isFile(rf) ? readText(rf).replace(/<!--[\s\S]*?-->/g, "") : "";
  const sec = report.match(/^##\s+(?:what was done|o que foi feito)\s*\n([\s\S]*?)(?=^##\s(?!#)|$(?![\s\S]))/im);
  if (!sec || sec[1].replace(/\s+/g, "").length < 40) {
    gaps.push("REPORT.md has no \"What was done\" section — run `report.mjs` (or paste `plan.mjs report`: each step's delivery and the files changed)");
  }
  const fills = (report.match(/<fill[^>]*>/g) || []).length;
  if (fills) gaps.push(`REPORT.md still has ${fills} <fill…> placeholder(s) — write the summary sentence and "How to run it" (the exact commands)`);
  const rounds = roundsOf(d);
  // the run's own transcripts say who did the work: each claimed subagent must be one that really ran
  if (transcriptsReadable(u) && (SUBAGENT_PROVIDERS.has(provider) || u.subagents.length)) {
    const spawned = u.subagents.length;
    const who = attribute(d, u, { plan, rounds });
    const lostRounds = [...who.rounds].filter(([, run]) => !run).map(([n]) => n);
    if (lostRounds.length) {
      gaps.push(`verification round(s) ${lostRounds.join(", ")} are recorded as an independent verifier but no subagent ran for them in this run's sessions — ` +
        "spawn the verifier (references/verifier.md) and record its answer; a self-check is accepted only with `--deviation` when subagents cannot be used here");
    }
    const bySub = plan.tasks.filter((t) => t.status === "done" && /subagent/i.test(t.by));
    const lost = bySub.filter((t) => !who.steps.get(t.id));
    if (spawned && lost.length) {
      const verifier = who.rounds.size ? 1 : 0;
      gaps.push(`${bySub.length} step(s) are recorded by: subagent${verifier ? " plus an independent verifier" : ""} but only ${bySub.length - lost.length} subagent(s) ran for them in this run's sessions ` +
        `(none for ${lost.slice(0, 8).map((t) => t.id).join(", ")}) — launch the subagents for real (plan.mjs brief <id>), or record who did the work`);
    }
    const par = plan.stages.filter((st) => st.mode === "parallel" && st.tasks.filter((t) => t.status === "done").length >= 2);
    if (!spawned && par.length) {
      gaps.push(`parallel stage(s) ${par.map((st) => st.n).join(", ")} were done without any subagent — log why (deviation) or run them as subagents`);
    }
  }
  // the round that closes the run judged by the main session itself, although this agent can start a verifier
  const closing = rounds.filter((r) => !r.early).at(-1);
  if (closing && /self/i.test(String(closing.by || "")) && !closing.deviation && canSpawn(provider, u) && independentVerifier(d)) {
    gaps.push(`verification round ${closing.round} is a self-check, but this agent can start subagents — the closing round needs the independent verifier ` +
      "(references/verifier.md): spawn it, then `verification.mjs record` (its answer is read from its transcript). Only if spawning is impossible here: `--by self-check --deviation \"why\"`");
  }
  return gaps;
}

/** config verification.independent_verifier (default true): false lets the main session judge its own work. */
export function independentVerifier(d) {
  const v = String(cfgGet("verification.independent_verifier", projectRoot(d), true)).trim().toLowerCase();
  return !["false", "no", "off", "0", "nao", "não"].includes(v);
}

// ---------- CLI ----------

function printProgress(d, p) {
  console.log(`plan: ${d}`);
  if (!p.exists) {
    console.log("  no PLAN.md — run `plan.mjs draft`");
    return;
  }
  console.log(`  ${progressLine(p) || "no steps yet — run `plan.mjs draft --force` and detail the steps"}`);
  for (const s of p.stages.filter((x) => x.total)) {
    const icon = { done: "✔", active: "▶", pending: "·", empty: "·" }[s.status];
    console.log(`  ${icon} stage ${s.n} · ${s.mode.padEnd(10)} ${s.done}/${s.total}  ${s.name}`);
    for (const t of s.tasks) {
      const m = { done: "[x]", active: "[~]", failed: "[!]", pending: "[ ]" }[t.status];
      console.log(`      ${m} ${t.id} ${short(t.title, 80)}${t.by ? ` (${t.by})` : ""}`);
    }
  }
}

/**
 * `plan.mjs start` for `ids` (also run by `done --start/--next`): marks them active, logs, prints the briefs.
 * Returns the exit code. Throws on an unknown step.
 */
function startSteps(d, ids, a) {
  const plan = parsePlan(d);
  // the plan review comes before the first step (e2e-flows, all-tests-green: configured, never run)
  const review = plan.tasks.every((t) => t.status === "pending") ? hookPending(d, "post_plan") : "";
  if (review) {
    console.error(`plan.mjs start: the post_plan review (${review}) has not run for this plan — \`hook.mjs run post_plan ${d}\` says how, ` +
      `then \`hook.mjs done post_plan ${d} --evidence "what it found and what changed in PLAN.md"\`. ` +
      `Only if it cannot run here: \`hook.mjs skip post_plan ${d} --reason "why"\` (a logged deviation).`);
    return 3;
  }
  const chosen = [];
  const again = [];
  const over = overHandoff(d);
  const handed = {}; // id → true: handed to a subagent for the context · false: kept in the main session
  const skipped = [];
  for (const id of ids) {
    const t = plan.tasks.find((x) => x.id === id);
    if (!t) throw new Error(`no step ${id} in PLAN.md`);
    // already running: a repeated command must not reset its start time or log it twice
    if (t.status === "active" && !a.force && (!a.by || a.by === t.by)) {
      again.push(t);
      continue;
    }
    const stage = plan.stages.find((s) => s.n === t.stage);
    const parallel = (stage?.mode === "parallel" && stage.tasks.length > 1) || inParallelGroup(d, t);
    // `draft` writes `by: main` on every sequential step, so above the handoff it is not refused: the step goes to a subagent, with a note
    const writtenMain = !parallel && over && !a.by && /\bby:\s*main\b/i.test(readLines(path.join(d, "PLAN.md"))[t.line] || "");
    const by = a.by || (!parallel && over ? "subagent" : (parallel && /^main/i.test(t.by) ? "subagent" : t.by) || (parallel ? "subagent" : "main"));
    if (!parallel && over) {
      handed[id] = /subagent/i.test(by);
      if (/^main/i.test(by)) {
        if (!a.deviation?.trim()) {
          console.error(`plan.mjs start: the main session's context is ${over.ctx} (limits.handoff_context ${over.limit}) — ${id} goes to a subagent: ` +
            `\`plan.mjs start ${id}\` prints its brief. To do it here anyway (a quick edit): --by main --deviation "why" (logged).`);
          return 3;
        }
        skipped.push(id);
      } else if (writtenMain) console.log(`[plan] ${id} says by: main in PLAN.md, but the context is above limits.handoff_context (${over.ctx} > ${over.limit}) — it goes to a subagent; to keep it here: --by main --deviation "why"`);
      else console.log(`[plan] ${id} goes to a subagent: the main session's context is ${over.ctx} (limits.handoff_context ${over.limit})`);
    }
    if (parallel && /^main/i.test(by) && a.deviation && WEAK(a.deviation)) {
      console.error(`plan.mjs start: "${a.deviation}" is not a reason to skip subagents — the user asked for the work to run in parallel. ` +
        "The only valid deviation is that subagents cannot be used here (no spawn tool, spawning denied or failing). Launch them with the briefs `plan.mjs start` prints.");
      return 3;
    }
    if (parallel && /^main/i.test(by) && !a.deviation) {
      console.error(`plan.mjs start: ${id} is in parallel stage ${stage.n} — its steps go to subagents launched in the same turn ` +
        `(\`plan.mjs start ${stage.tasks.filter((x) => x.status !== "done").map((x) => x.id).join(" ")}\` prints each brief). ` +
        "Only if that is impossible here: --by main --deviation \"why\" (logged, shown in the report).");
      return 3;
    }
    chosen.push([id, by, stage, parallel]);
  }
  for (const t of again) console.log(`[plan] ${t.id} is already started (by: ${t.by || "main"}) — nothing logged again; when it is finished: \`plan.mjs done ${t.id} --summary "…"\``);
  if (!chosen.length) return 0;
  // at most limits.max_parallel_agents subagents at once (all-tests-green: 7 running with 6 configured)
  const cap = parseInt(cfgGet("limits.max_parallel_agents", projectRoot(d), null) ?? "", 10);
  const running = plan.tasks.filter((t) => t.status === "active" && /subagent/i.test(t.by || "")).length;
  const asked = chosen.filter(([, by]) => /subagent/i.test(by));
  if (cap > 0 && asked.length && running + asked.length > cap && !a.force) {
    const room = Math.max(0, cap - running);
    console.error(`plan.mjs start: ${running} subagent step(s) already running and limits.max_parallel_agents is ${cap} — ` +
      (room ? `start ${asked.slice(0, room).map(([id]) => id).join(" ")} now and the rest as each one finishes` : "wait for one to finish (\`plan.mjs done\`)") +
      ". More at once slows every one of them (shared CPU, test databases).");
    return 3;
  }
  const newIds = chosen.map(([id]) => id);
  for (const [id, by, stage, parallel] of chosen) {
    editTask(d, id, (block) => [setMark(block[0], "active", by), ...block.slice(1)]);
    // a deviation excuses doing a parallel step in the main session; a step that runs alone needs none
    if (a.deviation && /^main/i.test(by) && parallel) appendLog(d, `deviation: stage ${stage?.n} — ${id} in the main session`, `- why: ${a.deviation}`);
    else if (skipped.includes(id)) {
      // the same reason once per run: every later step would repeat it (D11)
      const why = `- why: ${String(a.deviation).trim()}`;
      const seen = (readText(path.join(d, "LOG.md")).split(/^## /m).slice(1))
        .some((e) => /^[^\n]*context handoff skipped:/.test(e) && e.split(/\r?\n/).slice(1).some((l) => l.trim() === why));
      if (seen) console.log(`[plan] context handoff skipped again for ${id} (same reason as before, not logged)`);
      else appendLog(d, `context handoff skipped: ${id} in the main session`, why);
    }
    else if (a.deviation) console.log(`[plan] ${id} runs alone (sequential): it needs no deviation — --deviation ignored, nothing logged`);
  }
  starts(d, Object.fromEntries(newIds.map((id) => [id, Date.now()])));
  handoffs(d, Object.fromEntries(newIds.map((id) => [id, !!handed[id]])));
  const st = parseState(d);
  const keys = ["contract", "gate", "plan", "contrato", "plano"].includes(String(st.phase || "").toLowerCase()) ? { phase: "execution" } : {};
  const fresh = parsePlan(d);
  const started = fresh.tasks.filter((t) => newIds.includes(t.id));
  appendLog(d, `step started: ${newIds.join(" + ")}`, [...started.map((t) => `- ${t.id} ${t.title} (by: ${t.by || "main"})`), ...noteLines(a)].join("\n"));
  if (Object.keys(keys).length) {
    // "plan drafted" logged the skeleton from DONE.md; the plan that runs is the one filled in since
    const shape = planShape(fresh);
    appendLog(d, `plan final: ${shape.head}`, shape.body);
    setPhase(d, keys.phase);
  }
  const p = syncState(d);
  console.log(`[plan] started ${newIds.join(", ")} · ${progressLine(p)}`);
  printNotes(d);
  const subs = started.filter((t) => /subagent/i.test(t.by));
  if (subs.length) {
    console.log(`[plan] launch ${subs.length} subagent(s) NOW, all in this same turn (one spawn call each, in the same message), with these briefs. ` +
      "Start each one's description / Role with its step id (\"T2.1 …\"): `plan.mjs done` confirms the step from the subagent that names it in the transcripts.");
    for (const t of subs) console.log("\n" + subagentBrief(d, t));
    console.log(`\n[plan] when each returns: review its diff, run its check (verify.mjs <dir> D…), then \`plan.mjs done <id> --summary "…"\`.`);
  }
  const alsoReady = readySteps(d, fresh);
  if (alsoReady.length) {
    const busy = fresh.tasks.filter((t) => t.status === "active" && /subagent/i.test(t.by || "")).length;
    const room = cap > 0 ? Math.max(0, cap - busy) : alsoReady.length;
    const now = alsoReady.slice(0, room);
    const next = alsoReady.slice(room);
    if (now.length) {
      console.log(`[plan] ready too (their dependencies are done, files disjoint): start ${now.map((t) => t.id).join(", ")} in this same turn — ` +
        `\`plan.mjs start ${now.map((t) => t.id).join(" ")}\`, one subagent each`);
    }
    if (next.length) console.log(`[plan] ready next (limits.max_parallel_agents ${cap} reached): ${next.map((t) => t.id).join(", ")} — start each as one finishes`);
  }
  for (const s of fresh.stages.filter((x) => x.mode === "parallel" && started.some((t) => t.stage === x.n))) {
    if (started.some((t) => t.stage === s.n && /^main/i.test(t.by)) && s.tasks.length > 1) {
      console.log(`[plan] ⚠ a step of parallel stage ${s.n} is marked by: main — hand it to a subagent unless it must run alone (log why)`);
    }
  }
  return 0;
}

function main(argv) {
  let a;
  let pos;
  try {
    ({ opts: a, positionals: pos } = parseArgs(argv, {
      "--force": { name: "force", type: "bool" },
      "--json": { name: "json", type: "bool" },
      "--parallel": { name: "parallel", type: "string" },
      "--by": { name: "by", type: "string" },
      "--summary": { name: "summary", type: "string" },
      "--files": { name: "files", type: "string" },
      "--reason": { name: "reason", type: "string" },
      "--serial": { name: "serial", type: "string" },
      "--deviation": { name: "deviation", type: "string" },
      "--verify": { name: "verify", type: "bool" },
      "--start": { name: "start", type: "string" },
      "--next": { name: "next", type: "bool" },
      "--note": { name: "note", type: "string" },
    }));
  } catch (e) {
    console.error(`plan.mjs: ${e.message}`);
    return 2;
  }
  const CMDS = new Set(["draft", "start", "done", "fail", "report", "show", "brief"]);
  const cmdAt = pos.findIndex((x) => CMDS.has(x));
  const cmd = cmdAt >= 0 ? pos[cmdAt] : "show";
  const rest = pos.filter((_, i) => i !== cmdAt);
  const ids = rest.filter((x) => /^T\d+(\.\d+)*$/i.test(x)).map((x) => x.toUpperCase());
  const dirArg = rest.find((x) => !/^T\d+(\.\d+)*$/i.test(x));
  const d = findStateDir(dirArg || process.cwd());
  if (!d) {
    console.log("no long-run state (.longrun/…/STATE.md) here or above");
    return 1;
  }
  const f = path.join(d, "PLAN.md");

  if (cmd === "draft") {
    const cur = parsePlan(d);
    if (cur.exists && cur.tasks.length && !cur.template && !a.force) {
      console.error("plan.mjs: PLAN.md already has steps — pass --force to replace it");
      return 2;
    }
    const work = parseDone(d).filter((c) => !/nothing broken|nada quebrado/i.test(c.section) && c.status !== "passed");
    if (work.length >= 2 && !work.some((c) => c.files.length) && !a.serial) {
      console.error(`plan.mjs draft: ${work.length} open criteria and none declares files: — nothing can run in parallel, every step would run one after another.\n` +
        "Add to each criterion in DONE.md what it touches (`| files: src/x/**`) and what it waits for (`| after: D3`) — " +
        "scheduling hints, not contract (references/parallel.md) — then draft again.\n" +
        "Only if the work truly cannot be split: plan.mjs draft --serial \"why\" (logged).");
      return 3;
    }
    if (a.serial && work.length >= 2 && WEAK(a.serial)) {
      console.error(`plan.mjs draft: "${a.serial}" is not a reason for an all-serial plan. Declare files: (and after:) in DONE.md — ` +
        "criteria that share files or depend on each other are put in sequence by the scheduler itself. " +
        "--serial is only for when subagents cannot be used here (no spawn tool, spawning denied or failing).");
      return 3;
    }
    if (a.serial) appendLog(d, "plan: serial by choice", `- why: ${a.serial}`);
    const n = a.parallel ? parseInt(a.parallel, 10) : null;
    const { text, schedule: sch } = draft(d, { parallel: Number.isNaN(n) ? null : n });
    fs.writeFileSync(f, text, "utf8");
    const par = sch.stages.filter((s) => s.mode === "parallel");
    appendLog(d, `plan drafted: ${sch.stages.length} stage(s), ${par.length} parallel`,
      sch.stages.map((s) => `- stage ${s.n} (${s.mode}): ${s.ids.join(s.mode === "parallel" ? " + " : " → ")}`).join("\n"));
    console.log(`[plan] PLAN.md written: ${sch.stages.length} stage(s), ${par.length} parallel (up to ${sch.parallel} at once)`);
    for (const s of sch.stages) console.log(`  stage ${s.n} · ${s.mode.padEnd(10)} ${s.ids.join(s.mode === "parallel" ? " + " : " → ")}`);
    console.log("[plan] Now name the stages and replace every <fill…> with the concrete steps of each task.");
    syncState(d);
    return 0;
  }

  if (cmd === "report") {
    process.stdout.write(reportMarkdown(d));
    return 0;
  }

  if (cmd === "show") {
    const p = progress(d);
    if (a.json) console.log(JSON.stringify(p, null, 2));
    else printProgress(d, p);
    return 0;
  }

  if (!ids.length) {
    console.error(`plan.mjs ${cmd}: name the step(s), e.g. T2.1`);
    return 2;
  }
  try {
    if (cmd === "brief") {
      const plan = parsePlan(d);
      for (const id of ids) {
        const t = plan.tasks.find((x) => x.id === id);
        if (!t) throw new Error(`no step ${id} in PLAN.md`);
        console.log(subagentBrief(d, t));
      }
      return 0;
    }
    if (cmd === "start") return startSteps(d, ids, a);
    if (cmd === "done") {
      if (!a.summary || a.summary.trim().length < 10) {
        console.error("plan.mjs done: --summary is required — say what was built (components, behaviour, files), not only that tests pass");
        return 2;
      }
      if (a.verify) {
        // the step's own checks, in this call: no separate verify.mjs call before done
        const all = parsePlan(d).tasks;
        const tasks = all.filter((t) => ids.includes(t.id));
        // only criteria this done completes: one split across steps cannot pass before its last step
        const complete = (c) => all.filter((t) => t.criteria.includes(c)).every((t) => ids.includes(t.id) || t.status === "done");
        const want = [...new Set(tasks.flatMap((t) => t.criteria))].filter(complete);
        const crit = parseDone(d).filter((c) => want.includes(c.id) && c.command).map((c) => c.id);
        if (crit.length) {
          const timeoutS = parseInt(cfgGet("verification.command_timeout", projectRoot(d), null) || 900, 10) || 900;
          const { results, failed } = runVerify(d, crit, { timeoutS });
          for (const r of results) {
            const e = r.record;
            console.log(`${r.id}  ${e.exit === 0 ? "PASS" : "FAIL"}  ${r.cached ? `cached (passed at ${String(e.at).slice(11, 16)} on these same files)` : `exit ${e.exit} in ${e.duration_s}s`} — \`${e.cmd}\``);
            if (e.exit !== 0 && e.tail?.trim()) console.log(e.tail.trim().split("\n").slice(-15).map((l) => `      ${l}`).join("\n"));
          }
          if (failed) {
            // a failed own check is a failed attempt too (not only a verifier round): a step cannot spin in the
            // execution loop until the budget runs out without ever reaching the change of approach
            const counts = countFailedAttempts(d, results.filter((r) => r.record.exit !== 0).map((r) => r.id));
            for (const line of attemptAdvice(d, counts)) console.error(line);
            console.error(`plan.mjs done: ${ids.join(", ")} not recorded — ${failed} criterion command(s) failed. Fix it, then run done again.`);
            return 1;
          }
        }
      }
      const changed = changedFiles(d);
      const devs = deviations(d);
      let u; // usage.measure(), read once and only when a step claims a subagent
      const usageOnce = () => {
        if (u === undefined) {
          try {
            u = measure(d);
          } catch {
            u = null;
          }
        }
        return u;
      };
      const recorded = [];
      for (const id of ids) {
        const t = parsePlan(d).tasks.find((x) => x.id === id);
        if (!t) throw new Error(`no step ${id} in PLAN.md`);
        if (t.status === "pending") {
          console.error(`plan.mjs done: ${id} was never started — \`plan.mjs start ${id}\` before working on it (a parallel step gets its subagent brief there)`);
          return 3;
        }
        // a repeated command: the step keeps the record it has (one "step done" per step in LOG.md)
        if (t.status === "done" && t.done && !a.force) {
          console.log(`[plan] ${id} is already done${t.done ? ` (${short(t.done.replace(/^\s*-?\s*(done|feito)\s*:\s*/i, ""), 60)})` : ""} — nothing recorded again; ` +
            `to replace its record: \`plan.mjs done ${id} --force --summary "…"\``);
          continue;
        }
        if (/^main/i.test(t.by || "main") && inParallelGroup(d, t) && !devs.some((x) => x.valid && x.text.includes(id))) {
          console.error(`plan.mjs done: ${id} could run in parallel (DONE.md: independent, disjoint files:) but was done by the main session without a valid deviation. ` +
            `Redo it through a subagent, or — only if subagents cannot be used here — log it: \`plan.mjs start ${id} --by main --deviation "why"\`.`);
          return 3;
        }
        // `by: subagent` is what `start` planned; the transcripts say whether a subagent really ran for it
        let byNote = t.by || "main";
        let confirmed = false;
        if (/subagent/i.test(t.by || "")) {
          const usage = usageOnce();
          if (!transcriptsReadable(usage)) byNote = `${t.by} (unconfirmed: no transcript of this run's sessions to check)`;
          else {
            const run = attribute(d, usage).steps.get(id);
            if (run) {
              confirmed = true;
              byNote = `${t.by} · confirmed: ${run.provider || "subagent"} ${String(run.id || "").slice(0, 8)}${run.description ? ` — ${short(run.description, 50)}` : ""}`;
            } else if ((parallelStep(d, t) || handoffs(d)[id]) && !devs.some((x) => x.valid && x.text.includes(id))) {
              const since = starts(d)[id];
              console.error(`plan.mjs done: ${id} is recorded by: subagent, but no subagent ran for it in this run's sessions` +
                `${since ? ` since it started (${fmtLocal(new Date(since)).slice(11, 16)})` : ""} — ${usage.subagents.length} subagent transcript(s) read, each already matched to another step or round. ` +
                `Launch it with its brief (\`plan.mjs brief ${id}\`) and run done when it answers. ` +
                `If the main session did it because subagents cannot be used here: \`plan.mjs start ${id} --by main --deviation "why"\`, then done.`);
              return 3;
            } else {
              editTask(d, id, (block) => [setMark(block[0], t.status, "main"), ...block.slice(1)]);
              byNote = "main (it was marked by: subagent, but no subagent ran for it)";
              console.log(`[plan] ⚠ ${id}: no subagent ran for it in this run's sessions — recorded by: main`);
            }
          }
        }
        const bad = stepCheck(d, a.files ? a.files.split(/\s*,\s*/).filter(Boolean) : t.files.length ? matching(changed, t.files).map((x) => x.path) : changed.map((x) => x.path));
        if (bad) {
          console.error(`plan.mjs done: ${id} not recorded — commands.step_check failed (exit ${bad.exit}): \`${bad.cmd}\`\n${bad.tail}\n` +
            "Fix what it reports (in the step's files) and run done again.");
          if (recorded.length) syncState(d);
          return 3;
        }
        recorded.push(id);
        const since = starts(d)[id];
        let files = a.files ? a.files.split(/\s*,\s*/).filter(Boolean) : t.files.length ? matching(changed, t.files).map((x) => x.path) : [];
        // a file another step declares (files:) or already recorded as its delivery is not this step's
        const rest = parsePlan(d).tasks.filter((x) => x.id !== id);
        const claimed = (f) => rest.some((o) => o.files.some((g) => globRe(g).test(f)) ||
          ((o.done || "").split(/\s*·\s*(?:files|arquivos):\s*/i)[1] || "").split(/\s*,\s*/).includes(f));
        if (!a.files && since) {
          // what the step touched since it started and that no other step claims (its tests, too)
          const extra = touchedSince(d, changed, since).map((x) => x.path)
            .filter((f) => !files.includes(f) && !claimed(f))
            .filter((f) => !t.files.length || stem(f, t));
          files = [...files, ...extra];
        }
        // a step without files: (wiring, a CLI, a check): what changed since the gate that no other step claims
        if (!a.files && !files.length && !t.files.length) files = changed.map((x) => x.path).filter((f) => !claimed(f));
        const shown = files.length > 12 ? [...files.slice(0, 12), `… +${files.length - 12}`] : files;
        const none = t.files.length ? "" : ` · files: ${pt(d) ? "nenhum (só verificação)" : "none (check only)"}`;
        const line = `  - done: ${fmtLocal()} — ${a.summary.trim()}${shown.length ? ` · files: ${shown.join(", ")}` : none}`;
        editTask(d, id, (block) => [setMark(block[0], "done"), ...block.slice(1).filter((l) => !/^\s+[-*]\s+(done|feito)\s*:/i.test(l)), line]);
        const dur = since ? Date.now() - since : null;
        const ver = verifiedLines(d, t, since);
        appendLog(d, `step done: ${id} — ${short(t.title, 80)}`,
          [`- what: ${a.summary.trim()}`, `- by: ${byNote}`, `- criteria: ${t.criteria.join(", ") || "—"}`,
            `- files: ${files.length ? files.join(", ") : "(none found — pass --files)"}`,
            ...ver,
            ...(dur != null ? [`- took: ${took(dur)} (start → done)`] : []),
            ...noteLines(a)].join("\n"));
        // billing-e2e-realistic: T2.1–T2.3 were started and closed in the same minute because their work had
        // been done inside T1.2/T1.3 — the plan's timeline then says nothing about where the time went
        if (dur != null && dur < 60_000 && !ids.slice(1).length && !confirmed && !spawnedFor(d, t, since)) {
          console.log(`[plan] ⚠ ${id} closed ${took(dur)} after its start. If its work was done during another step, say so in --summary ` +
            `("ran during T1.2") — and next time \`plan.mjs start\` each step when its work begins, so the log times each one.`);
        }
        if (!files.length && t.files.length && changed.length) console.log(`[plan] ⚠ ${id}: nothing changed under its files: (${t.files.join(", ")}) — pass --files a,b with what it built`);
      }
      if (!recorded.length) return 0;
      const p = syncState(d);
      console.log(`[plan] done ${recorded.join(", ")} · ${progressLine(p)}`);
      printNotes(d);
      const room = () => { // what limits.max_parallel_agents still lets start (subagent steps)
        const cap = parseInt(cfgGet("limits.max_parallel_agents", projectRoot(d), null) ?? "", 10);
        const busy = parsePlan(d).tasks.filter((t) => t.status === "active" && /subagent/i.test(t.by || "")).length;
        return cap > 0 ? Math.max(0, cap - busy) : Infinity;
      };
      const startIds = a.next ? p.ready.slice(0, room()).map((t) => t.id)
        : String(a.start || "").split(/[\s,]+/).map((x) => x.trim().toUpperCase()).filter((x) => /^T\d+(\.\d+)*$/.test(x));
      if (startIds.length) {
        // the next steps in the same call: one request less (start's rules and limits apply)
        const code = startSteps(d, startIds, { ...a, note: undefined, force: false });
        if (code) return code;
      } else if (a.next) console.log("[plan] --next: no step is ready yet");
      if (p.ready.length && !startIds.length) {
        const cap2 = parseInt(cfgGet("limits.max_parallel_agents", projectRoot(d), null) ?? "", 10);
        const busy2 = parsePlan(d).tasks.filter((t) => t.status === "active" && /subagent/i.test(t.by || "")).length;
        const room2 = cap2 > 0 ? Math.max(0, cap2 - busy2) : p.ready.length;
        const ids2 = p.ready.slice(0, room2).map((t) => t.id);
        const next2 = p.ready.slice(room2).map((t) => t.id);
        if (ids2.length) {
          console.log(`[plan] ready NOW — their dependencies are done, do not wait for the rest of the stage: ${ids2.join(", ")}. ` +
            `Start them in this turn: \`plan.mjs start ${ids2.join(" ")}\` (one subagent each, launched together; the others keep running).`);
        }
        if (next2.length) console.log(`[plan] ready next (limits.max_parallel_agents ${cap2} reached): ${next2.join(", ")} — start each as one finishes`);
      }
      if (!a.files && !changed.length) console.log("[plan] ⚠ no changed files found (git) — pass --files a,b so the report says what was built");
      // a stage just closed with work left: its criteria can be verified now, in the background, while the next stages run
      const closed = parsePlan(d).stages.filter((st) => st.tasks.length && st.tasks.every((t) => t.status === "done") && st.tasks.some((t) => ids.includes(t.id)));
      if (closed.length && p.total && p.done < p.total) {
        const crit = [...new Set(closed.flatMap((st) => st.tasks.flatMap((t) => t.criteria)))];
        console.log(`[plan] stage ${closed.map((st) => st.n).join(", ")} delivered${crit.length ? ` (${crit.join(", ")})` : ""}: start an early verification round in the background now — ` +
          `\`node ${path.join(SCRIPTS_DIR, "verification.mjs")} scope ${d} --early\`, spawn the verifier on what it lists, keep executing (references/verifier.md)`);
      }
      if (!p.total || p.done === p.total) {
        // the phase moves with the plan, so usage and the dashboard time verification from here, not from the report
        if (p.total && ["execution", "execução", "execucao", "rework"].includes(String(parseState(d).phase || "").toLowerCase())) {
          setPhase(d, "verification");
        }
        console.log("[plan] every step is done: go to phase 4 (verification) — STATE.md phase: verification");
      }
      // the budget check after every step, here: no separate `usage.mjs --check` call (each call re-reads the context)
      return budgetCheck(d).then((lines) => {
        for (const l of lines) console.log(l);
        return 0;
      }, () => 0);
    }
    if (cmd === "fail") {
      for (const id of ids) {
        const t = editTask(d, id, (block) => [setMark(block[0], "failed"), ...block.slice(1)]);
        appendLog(d, `step failed: ${id} — ${short(t.title, 80)}`, [`- reason: ${a.reason || "(not given)"}`, ...noteLines(a)].join("\n"));
      }
      const p = syncState(d);
      console.log(`[plan] failed ${ids.join(", ")} · ${progressLine(p)}`);
      return 0;
    }
  } catch (e) {
    console.error(`plan.mjs: ${e.message}`);
    return 1;
  }
  return 2;
}

if (isMain(import.meta.url)) Promise.resolve(main(process.argv.slice(2))).then((c) => { process.exitCode = c; });
