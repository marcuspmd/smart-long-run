#!/usr/bin/env node
/**
 * The run's plan as stages of steps — what runs in parallel, what runs in sequence, where the run is
 * and what each step actually delivered.
 *
 * Usage:
 *   node plan.mjs [dir]                                   progress: % of steps, current stage, active steps
 *   node plan.mjs [dir] draft [--force] [--parallel N]    write PLAN.md from DONE.md (stages from waves.mjs)
 *   node plan.mjs [dir] start T2.1 [T2.2 …] [--by subagent|main|<who>]
 *   node plan.mjs [dir] done T2.1 --summary "what was built" [--files a.ts,b.ts]
 *   node plan.mjs [dir] fail T2.1 --reason "why"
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
import fs from "node:fs";
import path from "node:path";
import { get as cfgGet, projectRoot } from "./config_get.mjs";
import { fmtLocal, isFile, isMain, parseArgs, readText } from "./lib.mjs";
import { PLAN_MARK, parseDone, parsePlan, parseState } from "./state.mjs";
import { findStateDir } from "./statedir.mjs";
import { configuredParallel, globRe, schedule } from "./waves.mjs";

const pt = (d) => /^pt/i.test(String(cfgGet("language", projectRoot(d), null) || ""));

// ---------- progress ----------

/** Where the run is: steps done / total, the current stage, what is running and what comes next. */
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
  if (p.next.length) parts.push(`next: ${p.next.map((t) => t.id).join(", ")}`);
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
      check: "verificação", strategyFill: "<preencher: como cada tipo de critério será checado; em código, teste primeiro>",
      riskFill: "<preencher: risco → como detectar cedo>" }
    : { title: "Plan", strategy: "Verification strategy", stage: "Stage", par: "parallel", seq: "sequential", blocked: "sequential",
      risks: "Known risks", how: "how: <fill: concrete steps — files to create/change, components, data, edge cases>",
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
      ? (P ? `em ordem: ${s.ids.join(" → ")} (um depende do anterior ou compartilham arquivos)` : `in order: ${s.ids.join(" → ")} (each needs the previous one or they share files)`)
      : (P ? `${s.ids[0]} sozinho` : `${s.ids[0]} alone`);
    return (P ? "Sequencial: " : "Sequential: ") + `${reason}; ${deps}.`;
  };
  const out = [`# ${L.title} — ${st.run || path.basename(d)}`, "",
    `<!-- ${P ? "Gerado por plan.mjs draft a partir do DONE.md (after: / files:). Renomeie as etapas, detalhe cada passo (como / verificação) e divida passos grandes (T2.1, T2.2 …). Marcas: [ ] pendente · [~] em andamento · [x] feito · [!] falhou — use plan.mjs start / done." : "Generated by plan.mjs draft from DONE.md (after: / files:). Rename the stages, detail every step (how / check) and split big steps (T2.1, T2.2 …). Marks: [ ] pending · [~] in progress · [x] done · [!] failed — use plan.mjs start / done."} -->`,
    "", `## ${L.strategy}`, L.strategyFill, ""];
  sch.stages.forEach((s, i) => {
    const mode = s.mode === "parallel" ? L.par : s.mode === "blocked" ? L.blocked : L.seq;
    out.push(`## ${L.stage} ${s.n} — ${s.ids.join(" + ")} · ${mode}`, `> ${why(s, i)}`);
    s.ids.forEach((id, k) => {
      const c = byId.get(id);
      const text = c.text.replace(/^\([^)]*\)\s*[—-]?\s*/, "").replace(/^\((provisional|provisório|provisorio)\)\s*/i, "");
      const fields = [c.files.length ? ` | files: ${c.files.join(", ")}` : "", ` | by: ${s.mode === "parallel" ? "subagent" : "main"}`].join("");
      out.push(`- [ ] T${s.n}.${k + 1} ${short(text, 110)} (${id})${fields}`, `  - ${L.how}`, `  - ${L.check}: ${c.verify || "—"}`);
    });
    out.push("");
  });
  out.push(`## ${L.risks}`, `- ${L.riskFill}`, "");
  return { text: out.join("\n"), schedule: sch };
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
  if (by) l = /\s\|\s*(by|por)\s*:/i.test(l) ? l.replace(/(\s\|\s*(?:by|por)\s*:\s*)[^|]*/i, `$1${by}`) : `${l} | by: ${by}`;
  return l;
}

/** Keep STATE.md's "In progress" / "Next step" on the plan's real position. */
function syncState(d) {
  const p = progress(d);
  const P = pt(d);
  const line = (t) => `${t.id} ${short(t.title, 90)}${t.by ? ` (${t.by})` : ""}`;
  const head = p.stage ? `${P ? "Etapa" : "Stage"} ${p.stage.index}/${p.stage.of} (${p.stage.mode}) · ${p.done}/${p.total} ${P ? "passos" : "steps"} (${p.pct}%)` : `${p.done}/${p.total} (${p.pct}%)`;
  const now = p.activeTasks.length ? [head, ...p.activeTasks.map((t) => `- ${line(t)}`)].join("\n") : `${head}\n- ${P ? "nenhum passo em andamento" : "no step running"}`;
  const next = p.next.length
    ? p.next.map((t) => `- ${line(t)}`).join("\n") + (p.next.length > 1 ? `\n${P ? "(em paralelo: um subagente por passo, no mesmo turno)" : "(in parallel: one subagent per step, same turn)"}` : "")
    : (P ? "- todos os passos feitos: fase 4 (verificação) — verify.mjs, verificador independente, guard.mjs check" : "- every step done: phase 4 (verification) — verify.mjs, independent verifier, guard.mjs check");
  setStateSections(d, { "In progress": now, "Next step": next }, { updated: fmtLocal() });
  return p;
}

// ---------- changed files (git, since the gate) ----------

function git(root, args) {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return r.status === 0 ? r.stdout : null;
}

/** Files changed since the gate: [{path, status: A|M|D, added, deleted}] (git only; [] otherwise). */
export function changedFiles(d) {
  const root = projectRoot(d);
  let head = null;
  try {
    head = JSON.parse(readText(path.join(d, "contract.lock.json"))).baseline?.head || null;
  } catch {
    head = null;
  }
  if (!head) head = git(root, ["rev-parse", "--verify", "HEAD"])?.trim() || null;
  if (!head) return [];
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
  return [...out.values()].filter((f) => !f.path.startsWith(stateRel + "/")).sort((a, b) => a.path.localeCompare(b.path));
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
    out.push(`${P ? "Passos" : "Steps"}: ${p.done}/${p.total} (${p.pct}%) · ${p.stages.filter((s) => s.total).length} ${P ? "etapas" : "stages"} (${par} ${P ? "em paralelo" : "parallel"})`, "");
    for (const s of p.stages.filter((x) => x.total)) {
      out.push(`### ${P ? "Etapa" : "Stage"} ${s.n} — ${s.name || "—"} · ${s.mode}`, "",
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
    }));
  } catch (e) {
    console.error(`plan.mjs: ${e.message}`);
    return 2;
  }
  const CMDS = new Set(["draft", "start", "done", "fail", "report", "show"]);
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
    if (cmd === "start") {
      const plan = parsePlan(d);
      for (const id of ids) {
        const t = plan.tasks.find((x) => x.id === id);
        if (!t) throw new Error(`no step ${id} in PLAN.md`);
        const stage = plan.stages.find((s) => s.n === t.stage);
        const by = a.by || t.by || (stage?.mode === "parallel" ? "subagent" : "main");
        editTask(d, id, (block) => [setMark(block[0], "active", by), ...block.slice(1)]);
      }
      const st = parseState(d);
      const keys = ["contract", "gate", "plan", "contrato", "plano"].includes(String(st.phase || "").toLowerCase()) ? { phase: "execution" } : {};
      const fresh = parsePlan(d);
      const started = fresh.tasks.filter((t) => ids.includes(t.id));
      appendLog(d, `step started: ${ids.join(" + ")}`, started.map((t) => `- ${t.id} ${t.title} (by: ${t.by || "main"})`).join("\n"));
      if (Object.keys(keys).length) setStateSections(d, {}, keys);
      const p = syncState(d);
      console.log(`[plan] started ${ids.join(", ")} · ${progressLine(p)}`);
      for (const s of fresh.stages.filter((x) => x.mode === "parallel" && started.some((t) => t.stage === x.n))) {
        const idle = s.tasks.filter((t) => t.status === "pending");
        if (idle.length) {
          console.log(`[plan] stage ${s.n} is parallel: start ${idle.map((t) => t.id).join(", ")} too — one subagent each, in this same turn`);
        }
        if (started.some((t) => t.stage === s.n && /^main/i.test(t.by)) && s.tasks.length > 1) {
          console.log(`[plan] ⚠ a step of parallel stage ${s.n} is marked by: main — hand it to a subagent unless it must run alone (log why)`);
        }
      }
      return 0;
    }
    if (cmd === "done") {
      if (!a.summary || a.summary.trim().length < 10) {
        console.error("plan.mjs done: --summary is required — say what was built (components, behaviour, files), not only that tests pass");
        return 2;
      }
      const changed = changedFiles(d);
      for (const id of ids) {
        const t = parsePlan(d).tasks.find((x) => x.id === id);
        if (!t) throw new Error(`no step ${id} in PLAN.md`);
        const files = a.files ? a.files.split(/\s*,\s*/).filter(Boolean)
          : matching(changed, t.files).map((x) => x.path);
        const shown = files.length > 12 ? [...files.slice(0, 12), `… +${files.length - 12}`] : files;
        const line = `  - done: ${fmtLocal()} — ${a.summary.trim()}${shown.length ? ` · files: ${shown.join(", ")}` : ""}`;
        editTask(d, id, (block) => [setMark(block[0], "done"), ...block.slice(1).filter((l) => !/^\s+[-*]\s+(done|feito)\s*:/i.test(l)), line]);
        appendLog(d, `step done: ${id} — ${short(t.title, 80)}`,
          [`- what: ${a.summary.trim()}`, `- by: ${t.by || "main"}`, `- criteria: ${t.criteria.join(", ") || "—"}`,
            `- files: ${files.length ? files.join(", ") : "(none matched the step's files: — pass --files)"}`].join("\n"));
      }
      const p = syncState(d);
      console.log(`[plan] done ${ids.join(", ")} · ${progressLine(p)}`);
      if (!p.total || p.done === p.total) console.log("[plan] every step is done: go to phase 4 (verification)");
      return 0;
    }
    if (cmd === "fail") {
      for (const id of ids) {
        const t = editTask(d, id, (block) => [setMark(block[0], "failed"), ...block.slice(1)]);
        appendLog(d, `step failed: ${id} — ${short(t.title, 80)}`, `- reason: ${a.reason || "(not given)"}`);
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

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
