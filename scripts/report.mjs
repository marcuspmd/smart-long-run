#!/usr/bin/env node
/**
 * Write REPORT.md from the run's own records, leaving only the parts that need judgement to the agent.
 *
 * Usage:
 *   node report.mjs [dir] [--force] [--stdout]
 *
 * Filled from the files (no tokens spent): status line, assumptions and corrected provisional criteria,
 * "What was done" (plan.mjs report), the criteria table with each one's last command run and
 * verifier verdict, evidence (evidence.mjs markdown; the screenshots full size in a last appendix), deviations / disputed criteria / integrity acks
 * from LOG.md and DONE.md, the user's dashboard notes (inbox.mjs) and what was done with each, the verification rounds, integrity (guard.mjs) and usage (usage.mjs).
 * Left as <fill: …> for the agent: the one-sentence summary, "How to run it" (the runbook with the
 * exact commands used during verification) and, when the status needs it, the blocker / pause notes.
 * The web-admin run spent ~4 min of the main model writing a 38 KB report by hand; this is the same
 * report in under a second, plus a few short paragraphs.
 * An existing REPORT.md that is not the template is refreshed: the sections above are rebuilt from the records,
 * the agent's summary sentence, "How to run it" and its own sections are kept (refresh()). --force rewrites it all.
 * The stop hook refreshes it when the run reaches a final status, so a hand-edited report never closes the run stale.
 * Node.js 18+, built-in modules only.
 */
import { liveProcs } from "./procs.mjs";
import fs from "node:fs";
import path from "node:path";
import { get as cfgGet, projectRoot } from "./config_get.mjs";
import * as evidence from "./evidence.mjs";
import * as guard from "./guard.mjs";
import * as inbox from "./inbox.mjs";
import { isFile, isMain, parseArgs, readText } from "./lib.mjs";
import { reportMarkdown } from "./plan.mjs";
import { parseDone, parseState, runStatus } from "./state.mjs";
import { findStateDir } from "./statedir.mjs";
import { resolveEnvironment, stopHookInstalled } from "./env.mjs";
import * as usage from "./usage.mjs";
import { readRounds } from "./verification.mjs";

const ICON = { passed: "✅", failed: "❌", pending: "⏳", disputed: "❓" };
const one = (s, n = 140) => {
  const t = String(s || "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const esc = (s) => String(s || "").replace(/\|/g, "\\|");
const safe = (f, dflt) => {
  try {
    return f();
  } catch {
    return dflt;
  }
};

/** LOG.md entries: [{title, body}]. */
function logEntries(d) {
  const f = path.join(d, "LOG.md");
  if (!isFile(f)) return [];
  return readText(f).split(/\n(?=## )/).filter((b) => b.startsWith("## ")).map((b) => {
    const [head, ...rest] = b.split("\n");
    return { title: head.replace(/^##\s+\S+\s+\S+\s+—\s+/, "").trim(), body: rest.join("\n").trim() };
  });
}

/**
 * Why a DONE in STATE.md is not one the records support: the criteria not passed and the blocking integrity
 * findings (a FAILED verdict, no independent round, a weakened test…). [] when the DONE stands. The stop hook
 * refuses such a DONE twice and then sets PARTIAL itself; without the hook (Claude app, other agents) the report
 * still says PARTIAL, so a refused DONE never reaches the user as DONE.
 */
export function doneRefusal(d, crits = parseDone(d)) {
  const why = crits.filter((c) => c.status !== "passed").map((c) => c.id);
  const g = safe(() => guard.check(d), null);
  if (g?.sealed) why.push(...g.violations.filter((v) => v.blocking).map((v) => v.id));
  return why;
}

/** The status the records support: STATE.md's, except a refused DONE, which is PARTIAL. */
export function effectiveStatus(d, st = parseState(d), crits = parseDone(d)) {
  const status = runStatus(st);
  if (status !== "DONE") return { status, refused: [] };
  const refused = doneRefusal(d, crits);
  return refused.length ? { status: "PARTIAL", refused } : { status, refused };
}

/** "stop hook" | "protocol only": what LOG.md recorded in goal mode, else whether the stop hook is installed now. */
export function continuity(d, log = logEntries(d)) {
  const said = log.map((e) => e.title.match(/continuity:\s*(stop hook|protocol only)/i)?.[1]).filter(Boolean).at(-1);
  if (said) return said.toLowerCase();
  try {
    const root = projectRoot(d);
    return stopHookInstalled(root, resolveEnvironment(root)[0]) ? "stop hook" : "protocol only";
  } catch {
    return null;
  }
}

/** The whole REPORT.md text. */
export function build(d) {
  const st = parseState(d);
  const crits = parseDone(d);
  const eff = effectiveStatus(d, st, crits);
  const status = eff.status;
  const passed = crits.filter((c) => c.status === "passed").length;
  const rounds = safe(() => readRounds(d), []);
  const ev = safe(() => guard.latestEvidence(d), new Map());
  const u = safe(() => usage.measure(d), null);
  const log = logEntries(d);
  const name = st.run || path.basename(d);
  const out = [];

  const stats = [`${passed}/${crits.length} criteria passed`];
  const regular = rounds.filter((r) => !r.early);
  if (rounds.length) stats.push(`${regular.length} verification round(s)${rounds.length > regular.length ? ` + ${rounds.length - regular.length} early` : ""}`);
  if (u) stats.push(`${usage.fmtDur(u.active_s)} active`);
  const shown = eff.refused.length ? `${status} (DONE refused: ${eff.refused.slice(0, 6).join(", ")}${eff.refused.length > 6 ? ` +${eff.refused.length - 6}` : ""})` : status;
  out.push(`# Report — ${name}`, "", `**Status: ${shown}** — <fill: one sentence on the result> · ${stats.join(" · ")}`, "");
  // no gate and no stop hook: nothing held the session on the run but the protocol — the user should know that first
  const cont = st.gate === "assumed" || st.gate === "assumido" ? continuity(d, log) : null;
  if (cont === "protocol only") out.push("**Continuity: protocol only** — no stop hook held this run while you were away (gate: assumed); `bash scripts/install-hook.sh` or `/smart-long-run init` installs it.", "");
  if (eff.refused.length) {
    out.push("## DONE refused", "", "STATE.md said DONE, but the records do not support it, so this run is reported as PARTIAL:",
      ...eff.refused.map((id) => `- ${id}`), "");
  }

  // assumptions and corrected provisional criteria
  const spec = isFile(path.join(d, "SPEC.md")) ? readText(path.join(d, "SPEC.md")) : "";
  const assumed = spec.split("\n").filter((l) => /\((assumed|assumido|presumido)[^)]*\)/i.test(l)).map((l) => `- ${one(l.replace(/^\s*[-*]\s*/, ""), 300)}`);
  // gate approved: provisional criteria the lock does not know were added after the gate (follow-ups, findings): one line, no ⚠
  const lockIds = st.gate === "approved" ? safe(() => guard.readLock(d), null)?.criteria || {} : null;
  const isLate = (c) => lockIds && !lockIds[c.id];
  const provisional = crits.filter((c) => c.provisional && !isLate(c)).map((c) => `- ${c.id} is provisional (no gate): ${one(c.text)}`);
  const late = crits.filter((c) => c.provisional && isLate(c));
  const corrected = log.filter((e) => /^criterion corrected|^critério corrigido/i.test(e.title)).map((e) => `- ${e.title}: ${one(e.body, 300)}`);
  const firsts = [...assumed, ...provisional, ...corrected];
  if (firsts.length || st.gate === "assumed") {
    out.push("## ⚠ Assumptions made without a gate / provisional criteria corrected", "", ...(firsts.length ? firsts : ["- gate: assumed — see SPEC.md"]), "");
  }

  if (late.length) {
    const pt0 = /^pt/i.test(String(safe(() => cfgGet("language", projectRoot(d), null), "") || ""));
    out.push(pt0 ? "## Critérios adicionados depois do gate" : "## Criteria added after the gate", "",
      pt0 ? `${late.length} critérios adicionados depois do gate (follow-ups e achados da verificação — sem gate próprio): ${late.map((c) => c.id).join(", ")}`
        : `${late.length} criteria added after the gate (follow-ups and verification findings — no gate of their own): ${late.map((c) => c.id).join(", ")}`, "");
  }

  // criteria no independent round (not a self-check) ever judged: passed on the main session's word alone
  const pt = /^pt/i.test(String(safe(() => cfgGet("language", projectRoot(d), null), "") || ""));
  const judged = new Set(rounds.filter((r) => !/self/i.test(String(r.by || ""))).flatMap((r) => Object.keys(r.verdicts || {})));
  const unjudged = crits.filter((c) => !judged.has(c.id));
  if (unjudged.length && (rounds.length || crits.some((c) => c.status === "passed"))) {
    out.push(pt ? "## ⚠ Sem julgamento de rodada independente" : "## ⚠ Not judged by an independent round", "",
      ...unjudged.map((c) => `- ${c.id} — ${one(c.text)}`), "");
  }

  out.push(safe(() => reportMarkdown(d), "## What was done\n\n_(plan.mjs report failed — paste it by hand)_").trim(), "");

  out.push("<!-- The runbook: the exact commands used during verification, one ### per step (the dashboard makes each a card",
    "with a copy button): prerequisites, install, environment (never real secrets), database, start (ports), open it",
    "(URLs, demo accounts from the seed), run the tests. Drop the steps this result does not need. -->",
    "## How to run it", "", "### Install", "```bash", "<fill: command>", "```", "", "### Start", "```bash", "<fill: command>   # → http://localhost:<port>", "```", "",
    "### Run the tests", "```bash", "<fill: command>", "```", "");

  const last = rounds.at(-1);
  out.push("## Criteria", "", "| # | Criterion | Status | Evidence |", "|---|---|---|---|");
  for (const c of crits) {
    const e = ev.get(c.id);
    const bits = [];
    if (c.command) bits.push(e ? `\`${one(e.cmd || c.command, 70)}\` exit ${e.exit}${e.duration_s != null ? ` (${e.duration_s}s)` : ""}${e.shell_env ? ` with ${e.shell_env.join(" ")}` : ""}` : "command never ran");
    else bits.push("manual");
    const v = last?.verdicts?.[c.id];
    // say who judged it: a self-check is the main session reviewing its own work, not an independent verifier
    const judge = /self/i.test(String(last?.by || "")) ? "self-check" : "verifier";
    if (v) bits.push(`${judge}: ${v.replace("_", " ")}${last.carried?.[c.id] ? ` (carried from round ${last.carried[c.id]})` : ` (round ${last.round})`}`);
    out.push(`| ${c.id} | ${esc(one(c.text, 120))} | ${ICON[c.status] || c.status} | ${esc(bits.join(" · "))} |`);
  }
  out.push("");

  const kept = safe(() => evidence.curated(d), []);
  out.push(safe(() => evidence.markdown(d, kept), "## Evidence\n").trim(), "");

  const found = log.filter((e) => /^deviation|^desvio|^scope|^escopo|^integrity ack|^change of approach|^mudança de abordagem/i.test(e.title));
  // acks with one reason become one line (the Integrity section lists each file and what it lost)
  const acks = new Map();
  for (const e of found.filter((x) => /^integrity ack/i.test(x.title))) acks.set(e.body, [...(acks.get(e.body) || []), e.title]);
  const devs = found.filter((e) => !/^integrity ack/i.test(e.title)).map((e) => `- ${e.title}${e.body ? ` — ${one(e.body, 300)}` : ""}`);
  for (const [body, titles] of acks) {
    const head = titles.length > 1 ? `integrity ack: ${titles.length} findings (each listed under Integrity)` : titles[0];
    devs.push(`- ${head}${body ? ` — ${one(body, 300)}` : ""}`);
  }
  const disputed = crits.filter((c) => c.status === "disputed").map((c) => `- ${c.id} [?] — ${one(c.text)} (needs your decision; see LOG.md)`);
  out.push("## Deviations and disputed criteria", "", ...(devs.length || disputed.length ? [...disputed, ...devs] : ["- none"]), "");
  // what the user added from the dashboard while the run was going, and what the agent did with each (LOG.md)
  const notes = safe(() => inbox.markdown(d), "");
  if (notes) out.push(notes, "");

  if (status === "BLOCKED") out.push("## Blocker", "", "- What blocks: <fill>", "- Already tried: <fill>", "- To unblock, I need you to: <fill>", "");
  if (status === "PAUSED") {
    const byUser = String(st.stop_reason || "").trim().toLowerCase() === "user";
    out.push("## Paused", "", byUser ? `- ${pt ? "Pausado pelo usuário" : "Paused by the user"}${u ? ` — ${usage.budgetLine(u)}` : ""}` : `- Limit reached: ${st.stop_reason || "<fill>"}${u ? ` — ${usage.budgetLine(u)}` : ""}`,
      `- Open: ${crits.filter((c) => c.status !== "passed").map((c) => c.id).join(", ") || "—"}`,
      byUser ? "- To resume: say \"continua de onde parou\" when you want to go on" : "- To resume: say \"continua de onde parou\"; suggested new budget: <fill>", "");
  }

  if (rounds.length) {
    out.push("## Verification rounds", "");
    for (const r of rounds) {
      const who = r.subagent ? ` · subagent ${r.subagent.provider} ${String(r.subagent.id).slice(0, 8)}` : "";
      const dev = r.deviation ? ` · deviation: ${one(r.deviation, 120)}` : "";
      const reg = rounds.length > regular.length && !r.early ? ` (regular ${regular.indexOf(r) + 1})` : "";
      out.push(`- round ${r.round}${r.early ? " (early)" : reg} · ${String(r.at).slice(0, 16).replace("T", " ")} · ${r.by}${r.model ? ` (${r.model})` : ""}${who}${dev}: ` +
        `${r.final}${r.failed?.length ? ` (${r.failed.join(", ")})` : ""} — ${r.file}`);
    }
    out.push("");
  }

  const live = safe(() => liveProcs(d), []);
  if (live.length) out.push("## Background processes still running", "", ...live.map((p) => `- ${p.name} (pid ${p.pid}): \`${p.cmd}\``), "");
  out.push(safe(() => guard.markdown(guard.check(d)), "## Integrity\n").trim(), "");
  if (u) out.push(usage.markdown(u).trim(), "");
  // the screenshots last and full size, so they can actually be looked at (in the .md and in the PDF)
  const ap = safe(() => evidence.appendix(d, kept), "");
  if (ap) out.push(ap.trim(), "");
  // then the first lines of every text file kept as evidence: what each one holds, without opening it
  const fp = safe(() => evidence.fileAppendix(d, kept), "");
  if (fp) out.push(fp.trim(), "");
  return out.join("\n");
}

/** Placeholders the agent still has to fill. */
export const unfilled = (text) => (String(text).replace(/<!--[\s\S]*?-->/g, "").match(/<fill[^>]*>/g) || []).length;

/** REPORT.md is still the template (or empty): writing it loses nothing. */
export const isTemplate = (text) => !String(text || "").trim() || /\*\*Status: DONE \| PARTIAL \| BLOCKED \| PAUSED\*\*/.test(text);

// the "## " sections build() writes from the records: a refresh replaces them; every other section is the agent's
const GENERATED = /^(DONE refused|⚠ Assumptions made without a gate|Criteria added after the gate|Critérios adicionados depois do gate|⚠ Not judged by an independent round|⚠ Sem julgamento de rodada independente|What was done|O que foi feito|Criteria|Evidence|Deviations and disputed criteria|Notes from the user|Verification rounds|Integrity|Background processes still running|Usage|Appendix — screenshots|Appendix — files)\b/;
// written with <fill…> by build(), then by the agent: kept once filled in
const FILLED_BY_AGENT = /^(How to run it|Blocker|Paused)\b/;

/** { pre, sections: [{head, text}] } — "## " headings outside code fences. */
function sections(text) {
  const lines = String(text).split("\n");
  const out = { pre: [], sections: [] };
  let cur = null;
  let fence = false;
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (!fence && /^## (?!#)/.test(line)) {
      cur = { head: line.slice(3).trim(), lines: [line] };
      out.sections.push(cur);
      continue;
    }
    (cur ? cur.lines : out.pre).push(line);
  }
  return { pre: out.pre.join("\n"), sections: out.sections.map((s) => ({ head: s.head, text: s.lines.join("\n").replace(/\s+$/, "") })) };
}

/** The agent's one-sentence summary in an existing report's status line, or null. */
function summaryOf(text) {
  const line = String(text).split("\n").find((l) => /^\*\*Status: [^*]+\*\* — /.test(l));
  if (!line) return null;
  const rest = line.replace(/^\*\*Status: [^*]+\*\* — /, "");
  const cut = rest.search(/ · \d+\/\d+ criteria passed/);
  const s = (cut === -1 ? rest : rest.slice(0, cut)).trim();
  return s && !/<fill/.test(s) ? s : null;
}

/**
 * REPORT.md rebuilt from the records, keeping what the agent wrote: the summary sentence, "How to run it",
 * a filled Blocker / Paused note and every section of its own ("Bugs found", "Limits", …, placed after
 * "How to run it"). all-tests-green: the agent edited REPORT.md by hand after the last round and closed the run
 * on a header that still said "0/19 criteria passed", every criterion ⏳ and the usage of 40 min earlier.
 */
export function refresh(d, current = null) {
  const f = path.join(d, "REPORT.md");
  const cur = current ?? (isFile(f) ? readText(f) : "");
  const fresh = build(d);
  if (isTemplate(cur)) return fresh;
  const old = sections(cur);
  const neu = sections(fresh);
  const had = new Map(old.sections.filter((s) => FILLED_BY_AGENT.test(s.head)).map((s) => [s.head.match(FILLED_BY_AGENT)[1], s.text]));
  const own = old.sections.filter((s) => !GENERATED.test(s.head) && !FILLED_BY_AGENT.test(s.head)).map((s) => s.text);
  const sum = summaryOf(cur);
  // a refresh adds no <fill…> the agent had not been given: a report without a summary sentence stays without one
  const pre = sum ? neu.pre.replace("<fill: one sentence on the result>", sum.replace(/\$/g, "$$$$"))
    : /^\*\*Status: [^*]+\*\* — <fill/m.test(cur) ? neu.pre : neu.pre.replace("<fill: one sentence on the result> · ", "");
  const out = [pre.replace(/\s+$/, "")];
  let placed = false;
  for (const s of neu.sections) {
    const k = s.head.match(FILLED_BY_AGENT)?.[1];
    if (k && had.has(k)) out.push(/<fill/.test(had.get(k)) ? s.text : had.get(k));
    else if (!k) out.push(s.text);
    if (k === "How to run it") {
      out.push(...own);
      placed = true;
    }
  }
  if (!placed) out.splice(2, 0, ...own);
  return out.join("\n\n") + "\n";
}

function main(argv) {
  let a;
  let pos;
  try {
    ({ opts: a, positionals: pos } = parseArgs(argv, {
      "--force": { name: "force", type: "bool" },
      "--stdout": { name: "stdout", type: "bool" },
    }));
  } catch (e) {
    console.error(`report.mjs: ${e.message}`);
    return 2;
  }
  const d = findStateDir(pos[0] || process.cwd());
  if (!d) {
    console.log("no long-run state (.longrun/…/STATE.md) here or above");
    return 1;
  }
  const f = path.join(d, "REPORT.md");
  const cur = isFile(f) ? readText(f) : "";
  const kept = !isTemplate(cur) && !a.force;
  const text = kept ? refresh(d, cur).replace(/\n$/, "") : build(d);
  if (a.stdout) {
    console.log(text);
    return 0;
  }
  fs.writeFileSync(f, text + "\n", "utf8");
  if (kept) {
    const n = unfilled(text);
    console.log(`[report] REPORT.md refreshed from the records — your summary, "How to run it" and your own sections were kept` +
      (n ? `; ${n} <fill…> placeholder(s) left` : "") + " (--force rewrites it from scratch)");
    return 0;
  }
  const n = unfilled(text);
  console.log(`[report] REPORT.md written (${Math.round(Buffer.byteLength(text) / 1024)} KB)` +
    (n ? ` — fill the ${n} <fill…> placeholder(s): the one-sentence summary and "How to run it" (exact commands)` : ""));
  return 0;
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
