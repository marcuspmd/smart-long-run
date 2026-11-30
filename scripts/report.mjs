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
 * from LOG.md and DONE.md, the verification rounds, integrity (guard.mjs) and usage (usage.mjs).
 * Left as <fill: …> for the agent: the one-sentence summary, "How to run it" (the runbook with the
 * exact commands used during verification) and, when the status needs it, the blocker / pause notes.
 * The web-admin run spent ~4 min of the main model writing a 38 KB report by hand; this is the same
 * report in under a second, plus a few short paragraphs.
 * An existing REPORT.md that is not the template is kept unless --force.
 * Node.js 18+, built-in modules only.
 */
import fs from "node:fs";
import path from "node:path";
import * as evidence from "./evidence.mjs";
import * as guard from "./guard.mjs";
import { isFile, isMain, parseArgs, readText } from "./lib.mjs";
import { reportMarkdown } from "./plan.mjs";
import { parseDone, parseState, runStatus } from "./state.mjs";
import { findStateDir } from "./statedir.mjs";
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

/** The whole REPORT.md text. */
export function build(d) {
  const st = parseState(d);
  const status = runStatus(st);
  const crits = parseDone(d);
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
  out.push(`# Report — ${name}`, "", `**Status: ${status}** — <fill: one sentence on the result> · ${stats.join(" · ")}`, "");

  // assumptions and corrected provisional criteria
  const spec = isFile(path.join(d, "SPEC.md")) ? readText(path.join(d, "SPEC.md")) : "";
  const assumed = spec.split("\n").filter((l) => /\((assumed|assumido|presumido)[^)]*\)/i.test(l)).map((l) => `- ${one(l.replace(/^\s*[-*]\s*/, ""), 300)}`);
  const provisional = crits.filter((c) => c.provisional).map((c) => `- ${c.id} is provisional (no gate): ${one(c.text)}`);
  const corrected = log.filter((e) => /^criterion corrected|^critério corrigido/i.test(e.title)).map((e) => `- ${e.title}: ${one(e.body, 300)}`);
  const firsts = [...assumed, ...provisional, ...corrected];
  if (firsts.length || st.gate === "assumed") {
    out.push("## ⚠ Assumptions made without a gate / provisional criteria corrected", "", ...(firsts.length ? firsts : ["- gate: assumed — see SPEC.md"]), "");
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
    if (c.command) bits.push(e ? `\`${one(e.cmd || c.command, 70)}\` exit ${e.exit}${e.duration_s != null ? ` (${e.duration_s}s)` : ""}` : "command never ran");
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

  const devs = log.filter((e) => /^deviation|^desvio|^scope|^escopo|^integrity ack|^change of approach|^mudança de abordagem/i.test(e.title))
    .map((e) => `- ${e.title}${e.body ? ` — ${one(e.body, 300)}` : ""}`);
  const disputed = crits.filter((c) => c.status === "disputed").map((c) => `- ${c.id} [?] — ${one(c.text)} (needs your decision; see LOG.md)`);
  out.push("## Deviations and disputed criteria", "", ...(devs.length || disputed.length ? [...disputed, ...devs] : ["- none"]), "");

  if (status === "BLOCKED") out.push("## Blocker", "", "- What blocks: <fill>", "- Already tried: <fill>", "- To unblock, I need you to: <fill>", "");
  if (status === "PAUSED") {
    out.push("## Paused", "", `- Limit reached: ${st.stop_reason || "<fill>"}${u ? ` — ${usage.budgetLine(u)}` : ""}`,
      `- Open: ${crits.filter((c) => c.status !== "passed").map((c) => c.id).join(", ") || "—"}`,
      "- To resume: say \"continua de onde parou\"; suggested new budget: <fill>", "");
  }

  if (rounds.length) {
    out.push("## Verification rounds", "");
    for (const r of rounds) {
      const who = r.subagent ? ` · subagent ${r.subagent.provider} ${String(r.subagent.id).slice(0, 8)}` : "";
      const dev = r.deviation ? ` · deviation: ${one(r.deviation, 120)}` : "";
      out.push(`- round ${r.round}${r.early ? " (early)" : ""} · ${String(r.at).slice(0, 16).replace("T", " ")} · ${r.by}${r.model ? ` (${r.model})` : ""}${who}${dev}: ` +
        `${r.final}${r.failed?.length ? ` (${r.failed.join(", ")})` : ""} — ${r.file}`);
    }
    out.push("");
  }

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
  const text = build(d);
  if (a.stdout) {
    console.log(text);
    return 0;
  }
  const f = path.join(d, "REPORT.md");
  const cur = isFile(f) ? readText(f) : "";
  const template = !cur.trim() || /\*\*Status: DONE \| PARTIAL \| BLOCKED \| PAUSED\*\*/.test(cur);
  if (!template && !a.force) {
    console.error("report.mjs: REPORT.md already has content — pass --force to regenerate it (or --stdout to see the draft)");
    return 3;
  }
  fs.writeFileSync(f, text + "\n", "utf8");
  const n = unfilled(text);
  console.log(`[report] REPORT.md written (${Math.round(Buffer.byteLength(text) / 1024)} KB)` +
    (n ? ` — fill the ${n} <fill…> placeholder(s): the one-sentence summary and "How to run it" (exact commands)` : ""));
  return 0;
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
