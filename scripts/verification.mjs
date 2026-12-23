#!/usr/bin/env node
/**
 * Record each round of independent verification, in full, and apply its verdict.
 *
 * Usage:
 *   node verification.mjs record [dir] [--file <answer.md>] [--by verifier|self-check] [--model <m>]
 *        the verifier's answer is read from its own transcript (the subagent that ran for the round), verbatim;
 *        --file / stdin is only needed where transcripts cannot be read, and must agree with it when they can.
 *        A pasted answer that reads like a summary ("D1..D11: PASSED", the same evidence on every line, evidence
 *        pointing to the round file) is refused: the round keeps the verifier's own evidence per criterion.
 *   node verification.mjs list [dir] [--json]
 *   node verification.mjs show [dir] [<round>]
 *   node verification.mjs scope [dir] [--full|--early] [--json]   which criteria the next round judges
 *   node verification.mjs record [dir] --early                          an early round, during execution
 *   node verification.mjs contract [dir] [--file <answer.md>] [--by verifier|self-check] [--deviation "why"]
 *        the contract round (gate: assumed): a verifier's review of REQUEST/SPEC/DONE before the first step
 *
 * `record` keeps the verifier's whole answer and makes it count:
 *   - <state dir>/verification/round-<n>.md   the answer, verbatim, with a header line
 *   - <state dir>/verification/rounds.jsonl   one record per round: round, by, model, when, final
 *                                             verdict, verdict per criterion (machine-written)
 *   - DONE.md   every FAILED criterion becomes [!] with attempts + 1, every NOT VERIFIABLE one [!];
 *               a line per round under "## Independent verification", with the failed criteria
 *   - STATE.md  verification_round: <n>; phase: rework (rejected) or verification (approved)
 *   - LOG.md    one entry per round with the failures and the file that holds the answer
 * The answer is parsed from the format in references/verifier.md ("- D3: FAILED — …" lines and
 * "## Final verdict"); English and Portuguese verdict words are accepted. An answer with no verdict
 * line is still saved (nothing is lost) and the command exits 1.
 *
 * Rounds after the first are incremental (`scope`): the next round judges only the criteria that did not
 * pass, those whose `files:` changed since the previous round, and the manual ones without `files:` (end
 * to end, e.g. a browser check) when anything changed. The others carry their PASSED over — re-checked
 * only by re-running their commands (a command criterion without `files:` is exactly that: a regression run). A change outside every criterion's `files:` (shared wiring, config) makes the round full.
 * `record` fills the carried verdicts in, so the latest round always holds every criterion it has seen.
 * Early rounds (`--early`) run in the background during execution, on the criteria whose steps are done:
 * they can reject (→ [!]) but never approve; the final regular round then judges only what is left or changed.
 *
 * guard.mjs reads these rounds: a criterion marked [x] that the latest round FAILED, and a run with
 * every criterion [x] and no round recorded, are blocking findings until a new round approves.
 * A "## Request × result" line other than "all covered" rejects a regular round whatever the criteria say
 * (guard: request_gap), and each round keeps the wording (hash) of the criteria it judged, so a provisional
 * criterion corrected after the seal is judged again, with its before / after in the scope.
 * Node.js 18+, built-in modules only.
 */
import { spawnSync } from "node:child_process";
import { verifierModel } from "./verifier-model.mjs";
import fs from "node:fs";
import path from "node:path";
import { fmtLocal, isFile, isMain, isoLocal, parseArgs, readText } from "./lib.mjs";
import { get as cfgGet, projectRoot } from "./config_get.mjs";
import { findStateDir } from "./statedir.mjs";
import { parseDone, parsePlan, parseState } from "./state.mjs";
import { attribute, canSpawn, changedFiles, independentVerifier, transcriptsReadable, validReason } from "./plan.mjs";
import { resolveEnvironment } from "./env.mjs";
import { ENV_PROVIDER, loadMeta } from "./session.mjs";
import { checkpoint, measure } from "./usage.mjs";
import { globRe } from "./waves.mjs";
import { hookPending } from "./hook.mjs";
import { PROVIDERS } from "./providers/index.mjs";
import { weakCriteria } from "./verify.mjs";
import { correctedProvisional, latestEvidence, readLock } from "./guard.mjs";

/**
 * The configured post_verification review (a code review, usually) that has not run yet in this run, or null.
 * It belongs before the final round: run after an approved round (datasul-consult), its 6 blocking findings
 * reopened the run, the rework broke two criteria and the run closed on its last allowed round.
 */
export function pendingReview(d) {
  return hookPending(d, "post_verification") || null;
}

export const VERIFICATION_DIR = "verification";
const INDEX = "rounds.jsonl";
const PENDING = "pending.json"; // written by `scope`: when the verifier began, so changes made meanwhile count for the next round

/** Remember that a round starts now (CLI `scope`). */
export function markPending(d, early = false, judge = null) {
  const dir = path.join(d, VERIFICATION_DIR);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, PENDING), JSON.stringify({ started: isoLocal(), early, ...(judge ? { judge } : {}) }) + "\n", "utf8");
}

/**
 * What the verifier ran through `verify.mjs --verifier` since the round opened (pending.started; else since the
 * last round). N = every execution, M = distinct criteria, x = criteria whose latest run passed:
 * "verifier ran 22 command(s) on 22 criteria: 21/22 passed (latest run each)". null when it ran nothing.
 */
export function verifierRuns(d, pend, rounds = readRounds(d)) {
  const since = Date.parse(pend?.started || rounds.at(-1)?.at || "") || 0;
  const latest = new Map();
  let n = 0;
  const f = path.join(d, "evidence.jsonl");
  if (!isFile(f)) return null;
  for (const line of readText(f).split("\n")) {
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    if (!e || e.by !== "verifier" || !e.id || (Date.parse(e.at) || 0) < since) continue;
    n++;
    latest.set(e.id, e.exit === 0);
  }
  if (!n) return null;
  const ok = [...latest.values()].filter(Boolean).length;
  return `verifier ran ${n} command(s) on ${latest.size} criteria: ${ok}/${latest.size} passed (latest run each)`;
}

function readPending(d, early) {
  try {
    const p = JSON.parse(readText(path.join(d, VERIFICATION_DIR, PENDING)));
    return !!p.early === !!early && p.started ? p : null;
  } catch {
    return null;
  }
}

const WORDS = {
  PASSED: "PASSED", PASS: "PASSED", PASSOU: "PASSED", APROVADO: "PASSED", OK: "PASSED",
  FAILED: "FAILED", FAIL: "FAILED", FALHOU: "FAILED", REPROVADO: "FAILED", FALHA: "FAILED",
  "NOT VERIFIABLE": "NOT_VERIFIABLE", NOT_VERIFIABLE: "NOT_VERIFIABLE", "NÃO VERIFICÁVEL": "NOT_VERIFIABLE",
  "NAO VERIFICAVEL": "NOT_VERIFIABLE", "NÃO VERIFICAVEL": "NOT_VERIFIABLE",
};
// one id ("D3"), a range ("D1..D11", "D1–D11", "D13 a D19", "D1 to D4") or a list ("D2, D5 e D7")
const IDS = String.raw`D\d+(?:\s*(?:\.\.\.?|…|–|—|-|\bto\b|\ba\b|\baté\b)\s*D\d+)?(?:\s*(?:,|&|\be\b|\band\b)\s*D\d+(?:\s*(?:\.\.\.?|…|–|—|-|\bto\b|\ba\b|\baté\b)\s*D\d+)?)*`;
const VERDICT_RE = new RegExp(String.raw`^\s*(?:[-*+]\s*)?(?:\*\*)?(${IDS})(?:\*\*)?\s*(?:\([^)]*\)\s*)?[:—–-]\s*(?:\*\*)?(NOT[ _]VERIFIABLE|N[ÃA]O VERIFIC[ÁA]VEL|PASSED|PASSOU|PASS|APROVADO|FAILED|FALHOU|FAIL|FALHA|REPROVADO|OK)\b(?:\*\*)?\s*(?:[—–:-]\s*)?(.*)$`, "i");
const FINAL_HEAD_RE = /^#+\s*(final verdict|veredito final|veredicto final)/i;
const FINAL_RE = /\b(APPROVED|REJECTED|APROVADO|REPROVADO|REJEITADO)\b/i;

/** "D1..D4" → [D1..D4]; "D19, D21–D26, D28" → D19, D21..D26, D28; "D3 e D4" → [D3, D4]; "D3" → [D3]. */
export function expandIds(s) {
  const out = [];
  for (const piece of String(s).toUpperCase().split(/,|\bE\b|\bAND\b|&/)) {
    const ids = piece.match(/D\d+/g) || [];
    if (ids.length === 2 && /^\s*D\d+\s*(?:\.\.\.?|…|–|—|-|\bA\b|\bATÉ\b|\bTO\b)\s*D\d+\s*$/.test(piece)) {
      const [a, b] = ids.map((x) => +x.slice(1));
      if (b >= a && b - a < 200) {
        for (let i = a; i <= b; i++) out.push(`D${i}`);
        continue;
      }
    }
    out.push(...ids);
  }
  return [...new Set(out)];
}

/** { criteria: [{id, verdict, evidence, grouped}], final: 'APPROVED' | 'REJECTED' | null, failed: [ids] } */
export function parseVerdict(text) {
  const byId = new Map();
  let final = null;
  let inFinal = false;
  let inRequest = false;
  const request = [];
  for (const line of String(text || "").split(/\r?\n/)) {
    if (/^#+\s/.test(line)) {
      inFinal = FINAL_HEAD_RE.test(line);
      inRequest = REQUEST_HEAD_RE.test(line);
      continue;
    }
    if (inRequest) { // "## Request × result": every line but "all covered" is a sentence of the request not covered or not met
      const gap = requestGap(line);
      if (gap) request.push(gap);
      continue;
    }
    const m = line.match(VERDICT_RE);
    if (m && !inFinal) {
      const verdict = WORDS[m[2].toUpperCase().replace(/\s+/g, " ")] || "FAILED";
      const ids = expandIds(m[1]);
      for (const id of ids) byId.set(id, { id, verdict, evidence: m[3].trim(), ...(ids.length > 1 ? { grouped: true } : {}) });
      continue;
    }
    if (inFinal && !final) {
      const f = line.match(FINAL_RE);
      if (f) final = /^(APPROVED|APROVADO)$/i.test(f[1]) ? "APPROVED" : "REJECTED";
    }
  }
  const criteria = [...byId.values()].sort((a, b) => +a.id.slice(1) - +b.id.slice(1));
  const failed = criteria.filter((c) => c.verdict !== "PASSED").map((c) => c.id);
  // a final verdict that contradicts the criteria lines: the stricter one wins
  if (failed.length) final = "REJECTED";
  else if (!final && criteria.length) final = "APPROVED";
  return { criteria, final, failed, request };
}

const REQUEST_HEAD_RE = /^#+\s*(request\s*(?:×|x|vs\.?)\s*result|pedido\s*(?:×|x|vs\.?)\s*resultado)/i;
const COVERED_RE = /^(all covered|everything covered|nothing missing|none|tudo coberto|todas? (as frases )?cobert[ao]s?|nada faltando|nenhum[a]?)\b/i;

/** A line of the "Request × result" section → the gap it names, or null ("all covered", blank, prose without a bullet). */
export function requestGap(line) {
  const m = String(line).match(/^\s*[-*+]\s+(.*\S)\s*$/);
  if (!m) return null;
  const t = m[1].replace(/^\*\*|\*\*$/g, "").trim();
  return t && !COVERED_RE.test(t.replace(/^[—–-]\s*/, "")) ? t : null;
}

/** Every recorded round, oldest first: [{round, by, model, at, final, failed, verdicts, file}]. */
export function readRounds(d) {
  const f = path.join(d, VERIFICATION_DIR, INDEX);
  if (!isFile(f)) return [];
  const out = [];
  for (const line of readText(f).split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      /* skip */
    }
  }
  return out.sort((a, b) => a.round - b.round);
}

export const latestRound = (d) => readRounds(d).at(-1) || null;

/** The full answer of a round, or null. */
export function roundText(d, round) {
  const f = path.join(d, VERIFICATION_DIR, `round-${round}.md`);
  return isFile(f) ? readText(f) : null;
}

// the agents' own folders (skills, hooks, memory): never part of what a criterion delivers
const TOOLING = /^(\.agents|\.ai|\.claude|\.gemini|\.codex)\/|(^|\/)(test-results|coverage|playwright-report)\//;

/** project path → criteria of the steps whose `plan.mjs done` record lists it (LOG.md). */
export function builtBy(d) {
  const map = new Map();
  const log = path.join(d, "LOG.md");
  if (!isFile(log)) return map;
  for (const block of readText(log).split(/\n(?=## )/)) {
    if (!/^## .*step done: /.test(block)) continue;
    const crit = (block.match(/^- criteria: (.*)$/m)?.[1] || "").match(/D\d+/g) || [];
    const files = (block.match(/^- files: (.*)$/m)?.[1] || "").split(",").map((x) => x.trim()).filter((x) => x && !x.startsWith("("));
    for (const f of files) map.set(f, [...new Set([...(map.get(f) || []), ...crit])]);
  }
  return map;
}

/**
 * What the next round judges: { full, round, judge: [{id, why}], carry: [{id, from}], changed: [paths], why }.
 * `changed` = files changed since the gate whose mtime is after the previous round (or deleted).
 */
export function scope(d, opts = {}) {
  const s = scopeOf(d, opts);
  // what the verifier gets instead of the run's own account (plan.mjs report): the files changed since the seal
  if (!s.early) s.sinceSeal = filesSinceSeal(d);
  return s;
}

/** Files changed since the gate (state dir, agents' folders and generated output left out). */
export function filesSinceSeal(d) {
  try {
    return changedFiles(d).map((f) => f.path).filter((f) => !TOOLING.test(f) && !inState(d, f));
  } catch {
    return [];
  }
}

function scopeOf(d, { full = false, early = false } = {}) {
  const rounds = readRounds(d);
  const last = rounds.at(-1);
  const crits = parseDone(d);
  const round = (last?.round || 0) + 1;
  const all = (why) => {
    const corrected = safeCorrected(d);
    return { full: true, round, judge: crits.map((c) => ({ id: c.id, why, ...(corrected.get(c.id) && !corrected.get(c.id).judged ? { corrected: corrected.get(c.id) } : {}) })), carry: [], changed: [], why };
  };
  if (early) return earlyScope(d, rounds, crits, round);
  if (!last) return all("first round");
  if (full) return all("--full");
  const { changed, adopted, orphans: now, outside } = changes(d, crits, last);
  // files an early round could not attribute: the first regular round after it looks at everything
  const lastRegular = rounds.findLastIndex((r) => !r.early);
  const orphans = [...new Set([...now, ...rounds.slice(lastRegular + 1).flatMap((r) => r.orphans || [])])];
  const res = all(`changed outside every criterion's files: ${orphans.slice(0, 5).join(", ")}${orphans.length > 5 ? ` (+${orphans.length - 5})` : ""}`);
  if (orphans.length) return { ...res, changed, outside };
  const seen = latestVerdicts(rounds);
  const corrected = safeCorrected(d);
  const judge = [];
  const carry = [];
  for (const c of crits) {
    const s = seen.get(c.id);
    const mine = owns(c, changed, adopted);
    const fix = corrected.get(c.id);
    if (fix && !fix.judged) judge.push({ id: c.id, why: "provisional criterion corrected since the seal", corrected: fix });
    else if (!s) judge.push({ id: c.id, why: "not judged yet" });
    else if (s.v === "MISSING") judge.push({ id: c.id, why: `not judged in round ${s.missedIn}` });
    else if (s.v !== "PASSED") judge.push({ id: c.id, why: `${s.v.replace("_", " ")} in round ${s.round}` });
    else if (mine.length) judge.push({ id: c.id, why: `files changed: ${mine.slice(0, 3).join(", ")}${mine.length > 3 ? ` (+${mine.length - 3})` : ""}` });
    else if (!c.files.length && changed.length && !c.command) judge.push({ id: c.id, why: "no files: (end to end) and something changed" });
    else carry.push({ id: c.id, from: s.from, command: c.command || "" });
  }
  // D67: only documentation changed after an APPROVED regular round, and every criterion it pulled in is a command one: re-run, no verifier round
  const reg = rounds.findLast((r) => !r.early);
  const byId = new Map(crits.map((c) => [c.id, c]));
  if (reg?.final === "APPROVED" && judge.length && changed.length && changed.every(isDoc) &&
      judge.every((j) => j.why.startsWith("files changed") && byId.get(j.id)?.command)) {
    return { full: false, round, judge: [], rerun: judge.map((j) => j.id), docsOnly: true, carry: [...carry, ...judge.map((j) => ({ id: j.id, from: seen.get(j.id).from, command: byId.get(j.id).command }))], changed, outside, why: "only documentation changed" };
  }
  return { full: false, round, judge, carry, changed, outside, why: "incremental" };
}

/** guard.correctedProvisional, never breaking a scope. */
function safeCorrected(d) {
  try {
    return correctedProvisional(d);
  } catch {
    return new Map();
  }
}

/** The before / after lines of the corrected provisional criteria a round judges (they go into the verifier's prompt). */
export function correctedLines(judge) {
  const fmt = (w) => `${w.text}${w.verify ? ` | verify: ${w.verify}` : ""}`;
  return judge.filter((j) => j.corrected).flatMap((j) => [
    `  ${j.id} was corrected after the seal (no gate) — judge whether the new wording still demands everything the request asks; easier than before → FAILED:`,
    `    before: ${j.corrected.before ? fmt(j.corrected.before) : "(not kept: sealed by an older version — compare with REQUEST.md)"}`,
    `    after:  ${fmt(j.corrected.after)}`,
  ]);
}

/** Documentation outside test directories: changing it never needs a verifier, only the command criteria that own it. */
const isDoc = (f) => /\.(md|mdx|txt|rst)$/i.test(f) && !/(^|\/)(tests?|__tests__|spec)\//.test(f);

/** A path under the run's own state dir (.longrun/…), relative to the project root. */
function inState(d, f) {
  let rel;
  try {
    rel = path.relative(fs.realpathSync(projectRoot(d)), fs.realpathSync(d)).split(path.sep)[0];
  } catch {
    return false;
  }
  return !!rel && rel !== ".." && (f === rel || f.startsWith(`${rel}/`));
}

/** Files changed since a round began (or since the gate), split into the criteria that own them and orphans. */
function changes(d, crits, last) {
  const since = last ? Date.parse(last.started || last.at) || 0 : 0;
  const changed = changedFiles(d).filter((f) => {
    if (f.status === "D") return true;
    try {
      return fs.statSync(path.join(projectRoot(d), f.path)).mtimeMs >= since - 1000;
    } catch {
      return true;
    }
  }).map((f) => f.path).filter((f) => !TOOLING.test(f) && !inState(d, f));
  const owned = (f) => crits.some((c) => c.files.some((g) => globRe(g).test(f)));
  // a file outside every `files:` glob still belongs to the criteria of the step that built it (LOG.md "step done")
  const built = builtBy(d);
  const ids = new Set(crits.map((c) => c.id));
  const adopted = new Map(); // criterion → files it adopts
  const unowned = changed.filter((f) => !owned(f)).filter((f) => {
    const cs = (built.get(f) || []).filter((id) => ids.has(id));
    for (const id of cs) adopted.set(id, [...(adopted.get(id) || []), f]);
    return !cs.length;
  });
  // no step built it and the working tree is clean: it changed in a commit made outside the run (R35) — noted, not judged
  // with git.commit_per_milestone the run itself commits, so a later commit may be its own rework: never "outside"
  const perMilestone = /^(true|yes|on|1)$/i.test(String(cfgGet("git.commit_per_milestone", projectRoot(d), null) ?? ""));
  const outside = perMilestone ? [] : unowned.filter((f) => !built.has(f) && cleanInTree(d, f));
  const orphans = unowned.filter((f) => !outside.includes(f));
  return { changed: changed.filter((f) => !outside.includes(f)), adopted, orphans, outside };
}

/** True when git says the file has no uncommitted change (false outside git or on error). */
function cleanInTree(d, f) {
  if (f.startsWith('"')) return false; // git quoted a non-ASCII/special name: a pathspec would match nothing, so be conservative
  const r = spawnSync("git", ["status", "--porcelain", "--", f], { cwd: projectRoot(d), encoding: "utf8" });
  return r.status === 0 && !r.stdout.trim();
}

const owns = (c, changed, adopted) => [...changed.filter((f) => c.files.some((g) => globRe(g).test(f))), ...(adopted.get(c.id) || [])];

/** criterion → { v, from, round } from the latest round that judged or carried it. */
function latestVerdicts(rounds) {
  const seen = new Map();
  for (const r of rounds) {
    for (const [id, v] of Object.entries(r.verdicts || {})) seen.set(id, { v, from: (r.carried || {})[id] || r.round, round: r.round });
    // in the round's scope but given no verdict (R56): the earlier verdict no longer stands, the next scope judges it
    for (const id of r.missing || []) if (!(id in (r.verdicts || {}))) seen.set(id, { ...(seen.get(id) || {}), v: "MISSING", missedIn: r.round, round: r.round });
  }
  return seen;
}

/**
 * An early round, while execution goes on: the criteria whose plan steps are all done, not passed yet or
 * changed since. End-to-end criteria (no `files:`) and "Nothing broken" wait for the regular round at the end.
 */
function earlyScope(d, rounds, crits, round) {
  const last = rounds.at(-1);
  const plan = parsePlan(d);
  const { changed, adopted, orphans } = changes(d, crits, last);
  const seen = latestVerdicts(rounds);
  const delivered = (c) => {
    const steps = plan.tasks.filter((t) => t.criteria.includes(c.id));
    return steps.length ? steps.every((t) => t.status === "done") : c.status === "passed";
  };
  const judge = [];
  const carry = [];
  const pending = [];
  for (const c of crits) {
    const s = seen.get(c.id);
    if (!c.files.length || /nothing broken|nada quebrado/i.test(c.section || "") || !delivered(c)) {
      if (s?.v === "PASSED" && !owns(c, changed, adopted).length) carry.push({ id: c.id, from: s.from, command: c.command || "" });
      else pending.push(c.id);
      continue;
    }
    const mine = owns(c, changed, adopted);
    if (!s) judge.push({ id: c.id, why: "delivered, not judged yet" });
    else if (s.v === "MISSING") judge.push({ id: c.id, why: `not judged in round ${s.missedIn}` });
    else if (s.v !== "PASSED") judge.push({ id: c.id, why: `${s.v.replace("_", " ")} in round ${s.round}` });
    else if (mine.length) judge.push({ id: c.id, why: `files changed: ${mine.slice(0, 3).join(", ")}${mine.length > 3 ? ` (+${mine.length - 3})` : ""}` });
    else carry.push({ id: c.id, from: s.from, command: c.command || "" });
  }
  return { full: false, early: true, round, judge, carry, pending, changed, orphans, why: "early (execution goes on)" };
}

/** The lines `scope` prints, for the main session and the verifier's prompt. */
export function scopeText(s) {
  if (s.early) {
    if (!s.judge.length) return [`[verification] early: nothing delivered to judge yet${s.pending.length ? ` (waiting: ${s.pending.join(", ")})` : ""} — go on executing.`];
    return [
      `[verification] early round ${s.round} judges ${s.judge.length} delivered criteria while execution goes on:`,
      ...s.judge.map((j) => `  - ${j.id} — ${j.why}`),
      ...(s.carry.length ? [`  carried over (PASSED, untouched since): ${s.carry.map((c) => c.id).join(", ")}`] : []),
      ...(s.pending.length ? [`  left for the final round (not delivered yet, end to end or "Nothing broken"): ${s.pending.join(", ")}`] : []),
      `  Spawn the verifier in the background now (judge only ${s.judge.map((j) => j.id).join(", ")}; no browser pass of the whole app), ` +
        "keep executing, and when it answers: `verification.mjs record <state_dir> --early`. A FAILED one becomes [!]: fix it before the final round.",
    ];
  }
  const review = s.review ? [`  Before spawning the verifier: run the post_verification review now (\`hook.mjs run post_verification <state_dir>\` → ${s.review}), ` +
    "fix its blocking findings and give each one a new criterion D<n> whose verify: runs a regression test written for it — this round then judges the fixes, instead of a review reopening an approved run. " +
    "Then `hook.mjs done post_verification <state_dir> --evidence \"…\"` (or `skip --reason` if it cannot run here)."] : [];
  // while the verifier runs, the main session waits: the suite twice at once doubles load and time (all-tests-green)
  const note = s.outside?.length ? [`  committed outside the run (not judged): ${s.outside.slice(0, 8).join(", ")}${s.outside.length > 8 ? ` (+${s.outside.length - 8})` : ""}`] : [];
  const hold = "  While it runs, do not re-run the suite or the other long commands yourself (verify.mjs holds those until `record`): wait for its answer.";
  const fixes = correctedLines(s.judge);
  const files = s.sinceSeal?.length ? [`  Give the verifier the files changed since the seal (not plan.mjs report — the run's own account would anchor it): ` +
    `${s.sinceSeal.slice(0, 30).join(", ")}${s.sinceSeal.length > 30 ? ` (+${s.sinceSeal.length - 30})` : ""}`] : [];
  if (s.full) return [`[verification] round ${s.round} judges all ${s.judge.length} criteria (${s.why}).`, ...fixes, ...files, ...note, hold, ...review];
  if (s.docsOnly) return [`[verification] round ${s.round}: only documentation changed since round ${s.round - 1} (approved) — no verifier round: re-run \`verify.mjs <state_dir> ${s.rerun.join(" ")}\`; a pass keeps them [x].`, ...note];
  if (!s.judge.length) return [`[verification] round ${s.round}: nothing changed since round ${s.round - 1} and every criterion passed — no new round needed.`, ...note, ...review];
  const cmds = s.carry.filter((c) => c.command).map((c) => c.id);
  return [
    `[verification] round ${s.round} judges ${s.judge.length} of ${s.judge.length + s.carry.length} criteria (incremental):`,
    ...s.judge.map((j) => `  - ${j.id} — ${j.why}`),
    ...fixes,
    ...files,
    ...(s.carry.length ? [`  carried over (PASSED, files untouched since): ${s.carry.map((c) => `${c.id} (round ${c.from})`).join(", ")}`] : []),
    ...(s.changed.length ? [`  changed since round ${s.round - 1}: ${s.changed.slice(0, 12).join(", ")}${s.changed.length > 12 ? ` (+${s.changed.length - 12})` : ""}`] : []),
    ...note,
    hold,
    `  Tell the verifier: judge only ${s.judge.map((j) => j.id).join(", ")} in full; for end-to-end criteria focus on the flows the changed files touch.` +
      (cmds.length ? ` For the carried ones, only re-run their commands as a regression check (\`verify.mjs <state_dir> ${cmds.join(" ")} --verifier\`) — no review; one that fails is FAILED.` : ""),
    ...review,
  ];
}

const CRIT_LINE = /^(\s*-\s*\[)([ xX!?])(\]\s*)(D\d+)\b(.*)$/;

function applyToDone(d, rec, parsed) {
  const out = { flipped: [], notFlipped: [] };
  const f = path.join(d, "DONE.md");
  if (!isFile(f)) return out;
  const verdicts = new Map(parsed.criteria.map((c) => [c.id, c]));
  const lines = readText(f).split("\n");
  const evid = latestEvidence(d);
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(CRIT_LINE);
    if (!m) continue;
    const v = verdicts.get(m[4].toUpperCase());
    if (v && v.verdict === "PASSED" && m[2] === "!") { // judged PASSED after an earlier failure: back to [x] if the evidence agrees
      const id = m[4].toUpperCase();
      const crit = parseDone(d).find((c) => c.id === id);
      const hasCmd = !!crit?.command;
      const e = hasCmd ? evid.get(id) : null;
      if (hasCmd && !(e && e.exit === 0)) {
        out.notFlipped.push({ id, why: e ? `latest evidence failed (exit ${e.exit})` : "no evidence recorded" });
        continue;
      }
      if (hasCmd && !e.hash) {
        out.notFlipped.push({ id, why: "evidence has no hash (recorded before hashes existed) — run verify.mjs" });
        continue;
      }
      if (hasCmd && e.hash !== crit.hash) { // an exit-0 run of an older verify command proves nothing about this one
        out.notFlipped.push({ id, why: "evidence is for an older version of the criterion — run verify.mjs" });
        continue;
      }
      let end = i + 1;
      while (end < lines.length && /^\s+-\s*failed:/i.test(lines[end])) end++;
      lines.splice(i + 1, end - i - 1, hasCmd ? `  - evidence: round ${rec.round} PASSED · verify.mjs ${e.at} exit 0` : `  - evidence: round ${rec.round} PASSED (manual)`);
      lines[i] = `${m[1]}x${m[3]}${m[4]}${m[5]}`;
      out.flipped.push(id);
      continue;
    }
    if (!v || v.verdict === "PASSED") continue;
    let rest = m[5];
    if (v.verdict === "FAILED") rest = rest.replace(/(\|\s*(?:attempts|tentativas)\s*:\s*)(\d+)\s*$/i, (_, a, n) => `${a}${+n + 1}`);
    lines[i] = `${m[1]}!${m[3]}${m[4]}${rest}`;
  }
  const one = (s) => String(s).replace(/\s+/g, " ").trim().slice(0, 300);
  const entry = [`- round ${rec.round}: ${fmtLocal()} — ${rec.by}${rec.model ? ` (${rec.model})` : ""}: ` +
    `${rec.final}${rec.failed.length ? ` (${rec.failed.join(", ")})` : ""} — ${VERIFICATION_DIR}/round-${rec.round}.md`];
  for (const c of parsed.criteria) if (c.verdict !== "PASSED") entry.push(`  - ${c.id}: ${c.verdict.replace("_", " ")} — ${one(c.evidence)}`);
  let text = lines.join("\n");
  const head = /^## (Independent verification|Verificação independente)\s*$/im;
  if (!head.test(text)) text = text.replace(/\s*$/, "\n\n## Independent verification\n");
  // append at the end of the section (before the next "## " heading, or at the end of the file)
  const hm = head.exec(text);
  const after = text.slice(hm.index + hm[0].length);
  const next = after.search(/\n## /);
  const cut = next === -1 ? text.length : hm.index + hm[0].length + next;
  const before = text.slice(0, cut).replace(/\s*$/, "\n");
  text = before + entry.join("\n") + "\n" + text.slice(cut).replace(/^\n*/, next === -1 ? "" : "\n");
  fs.writeFileSync(f, text, "utf8");
  return out;
}

/** Usage snapshots the phase now, not at the end of the turn (plan.mjs setPhase says why). */
function snapPhase(d) {
  try {
    checkpoint(d);
  } catch {
    /* usage is a report, never a reason to fail */
  }
}

/** STATE.md phase: <phase> (and updated:). */
export function setPhase(d, phase) {
  const f = path.join(d, "STATE.md");
  if (!isFile(f)) return;
  const t = readText(f).replace(/^(\s*phase\s*:\s*)([^#\n]*?)(\s*(?:#.*)?)$/m, (_, a, _v, c) => `${a}${phase}${c}`)
    .replace(/^(\s*updated\s*:\s*)([^#\n]*?)(\s*(?:#.*)?)$/m, (_, a, _v, c) => `${a}${fmtLocal()}${c}`);
  fs.writeFileSync(f, t, "utf8");
  snapPhase(d);
}

// STATE.md's verification_round counts regular rounds only: early rounds judge part of the work while it runs
// and must not eat the max_verification_rounds budget (datasul-consult: 2–3 early rounds left 2–3 regular ones)
function applyToState(d, rec) {
  const f = path.join(d, "STATE.md");
  if (!isFile(f)) return;
  const set = (text, key, value) => {
    const re = new RegExp(`^(\\s*${key}\\s*:\\s*)([^#\\n]*?)(\\s*(?:#.*)?)$`, "m");
    return re.test(text) ? text.replace(re, (_, a, _v, c) => `${a}${value}${c}`) : text;
  };
  let t = readText(f);
  t = set(t, "verification_round", readRounds(d).filter((r) => !r.early).length);
  t = set(t, "phase", rec.final === "APPROVED" ? "verification" : "rework");
  t = set(t, "updated", fmtLocal());
  fs.writeFileSync(f, t, "utf8");
}

/** The last "follow-up N — reopened" entry of LOG.md: {n, ms} (title time is local, minute precision), or null. */
export function sinceReopen(d) {
  const f = path.join(d, "LOG.md");
  if (!isFile(f)) return null;
  let last = null;
  const re = /^##\s+(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})\s+—\s+follow-up\s+(\d+)\s+—\s+(?:reopened|opened|reaberto)/i;
  const lines = readText(f).split("\n");
  lines.forEach((line, i) => {
    const m = re.exec(line);
    if (m) last = { n: +m[6], ms: new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime(), line: i };
  });
  return last;
}

/**
 * The regular rounds that count for the current follow-up. LOG titles have minute precision, so the rule is LOG order:
 * a round counts when its "verification round N" entry comes after the reopen entry (time only when it has no entry).
 */
export function roundsSinceReopen(d, rounds = readRounds(d)) {
  const reopen = sinceReopen(d);
  const reg = rounds.filter((x) => !x.early);
  if (!reopen) return reg;
  const lines = readText(path.join(d, "LOG.md")).split("\n");
  const at = (n) => lines.findLastIndex((l) => new RegExp(`^##\\s.*—\\s+verification round ${n}\\s+—`).test(l));
  return reg.filter((x) => {
    const i = at(x.round);
    return i >= 0 ? i > reopen.line : Date.parse(x.at) >= reopen.ms;
  });
}

/**
 * Where the run stands after a round: the regular rounds used against max_rounds (early rounds never count —
 * essenzza-erp: 10 early REJECTED rounds were read as 10 of the 5 allowed and the limit had to be raised to 30),
 * and a criterion that keeps failing round after round (D26 there: 5 rounds, 6 h, a verifier finding a new
 * escape each time) — that is a moving bar or a criterion that cannot be met as written, not more rework.
 */
export function budgetLines(d, rec, failed = rec.failed || []) {
  const rounds = readRounds(d);
  const total = rounds.filter((x) => !x.early).length;
  const reopen = sinceReopen(d);
  const regular = roundsSinceReopen(d, rounds).length; // LOG order, not minute-precision titles
  const early = rounds.length - total;
  const max = parseInt(String(parseState(d).max_rounds ?? ""), 10) || 5;
  const stuckAt = parseInt(String(cfgGet("limits.max_failures_per_criterion", projectRoot(d), 3) ?? 3), 10) || 3;
  const out = [];
  if (failed.length) out.push(`  DONE.md: ${failed.join(", ")} → [!]` + (rec.early ? " — fix them while executing; the final round re-judges them" : "; STATE.md: phase rework"));
  out.push(rec.early
    ? `  limit: early rounds never count toward max_rounds — regular rounds used ${regular}/${max} (${early} early so far)`
    : `  limit: regular round ${regular}/${max}${reopen ? ` since follow-up ${reopen.n} (run total ${total})` : ""}${early ? ` (+${early} early, not counted)` : ""}`);
  if (!rec.early && rec.final !== "APPROVED" && regular >= max) {
    out.push(`  ⛔ round limit reached (${regular}/${max} regular rounds${reopen ? ` since follow-up ${reopen.n}; run total ${total}` : ""}): status BLOCKED — report what is still [!]; the user may raise limits.max_verification_rounds`);
  }
  for (const id of failed) {
    const hits = rounds.filter((x) => (x.failed || []).includes(id)).map((x) => x.round);
    if (hits.length >= stuckAt) {
      out.push(`  ⚠ ${id} failed in ${hits.length} rounds (${hits.join(", ")}): stop reworking it blind. Read the last answers — ` +
        "a new reason each time is a moving bar (references/verifier.md, \"A fixed bar\"): judge it against the criterion as written. " +
        "If it cannot be met as written, mark it [?] with the evidence and ask the user (WAITING_USER).");
    }
  }
  return out;
}

function appendLog(d, title, body) {
  const f = path.join(d, "LOG.md");
  if (!isFile(f)) return;
  fs.appendFileSync(f, `\n## ${fmtLocal()} — ${title}\n${body ? body + "\n" : ""}`, "utf8");
}

const isSelf = (by) => /self/i.test(String(by || ""));

/** The agents that drive this run: the sessions attached to it, else the one detected here. */
function runProviders(d, environ = process.env) {
  const out = new Set(loadMeta(d).sessions.map((s) => s.provider || "claude"));
  if (!out.size) {
    const env = resolveEnvironment(projectRoot(d), environ)[0];
    if (ENV_PROVIDER[env]) out.add(ENV_PROVIDER[env]);
  }
  return [...out];
}

/**
 * May this answer be recorded as `by`? The rules for every agent:
 *   - self-check: only where no subagent can be started (no spawn tool, and none seen in the run's transcripts),
 *     when the config turns the independent verifier off, or with a --deviation saying why spawning is impossible here
 *   - an independent verifier: a subagent must have run for this round in the run's sessions (when they can be read)
 * Returns { ok, error?, deviation?, subagent? }. `u` = usage.measure() (null: read it here).
 */
export function admit(d, { by = "verifier", deviation = "", early = false } = {}, { u, environ = process.env } = {}) {
  if (u === undefined) {
    try {
      u = measure(d);
    } catch {
      u = null;
    }
  }
  const providers = runProviders(d, environ);
  if (isSelf(by)) {
    const spawnable = providers.some((p) => canSpawn(p, u)) || canSpawn(null, u);
    if (!spawnable || !independentVerifier(d)) return { ok: true };
    if (deviation && validReason(deviation)) return { ok: true, deviation: deviation.trim() };
    const seen = u?.subagents?.length ? ` (${u.subagents.length} subagent(s) already ran in this run)` : "";
    return {
      ok: false,
      error: (deviation ? `"${deviation}" is not a reason to judge your own work. ` : "") +
        `this agent can start subagents (${providers.join(", ") || "detected"})${seen}: the round needs the independent verifier — ` +
        "spawn it with the prompt in references/verifier.md, then `verification.mjs record <dir>` (its answer is read from its transcript). " +
        "Only if spawning is impossible here (no spawn tool, spawning denied or failing): `--by self-check --deviation \"why\"` (logged, shown in the report).",
    };
  }
  if (!transcriptsReadable(u)) return { ok: true }; // nothing to check against: the round says who judged it
  const rounds = readRounds(d);
  const pend = readPending(d, early);
  const round = (rounds.at(-1)?.round || 0) + 1;
  const mine = { round, by, at: isoLocal(), ...(pend ? { started: pend.started } : {}) };
  const run = attribute(d, u, { rounds: [...rounds, mine] }).rounds.get(round);
  // the model it really ran on, for a round recorded without --model (chat-web's rounds had none)
  if (run) {
    return { ok: true, model: run.model || "", transcript: run.file || null,
      subagent: { provider: run.provider || "", id: String(run.id || ""), ...(run.description ? { description: run.description.slice(0, 120) } : {}) } };
  }
  return {
    ok: false,
    error: `recorded as an independent verifier, but no subagent ran for round ${round} in this run's sessions` +
      `${pend ? ` since it was opened (${String(pend.started).slice(11, 16)})` : ""} — ${u.subagents.length} subagent transcript(s) read, each already matched to a step or an earlier round. ` +
      "Spawn the verifier (references/verifier.md) and record its answer. If the main session judged the work itself, say so: `--by self-check` " +
      "(where subagents can be started it also needs `--deviation \"why\"`).",
  };
}

/** The verifier's own answer: the last message in its transcript, or null where the agent cannot be read. */
export function verifierAnswer(provider, file) {
  if (!file) return null;
  const p = PROVIDERS[provider] || null;
  try {
    return p?.finalText ? p.finalText(file) : null;
  } catch {
    return null;
  }
}

const sameVerdicts = (a, b) => {
  const va = new Map(a.criteria.map((c) => [c.id, c.verdict]));
  const vb = new Map(b.criteria.map((c) => [c.id, c.verdict]));
  return [...new Set([...va.keys(), ...vb.keys()])].filter((id) => va.get(id) !== vb.get(id))
    .map((id) => `${id} (verifier: ${va.get(id) || "not judged"}, yours: ${vb.get(id) || "missing"})`);
};

/**
 * Why an answer written down by the main session (not read from the verifier's transcript) looks like a
 * summary of the verdicts rather than the verifier's answer, or null. e2e-flows / all-tests-green: the main
 * session wrote every round-2 line with a loop — "D{i}: PASSED — rodada 2 (opus), ver …/round-2.md" — and the
 * verifier's evidence per criterion (file:line, counts) was lost.
 */
export function transcribed(parsed) {
  const passed = parsed.criteria.filter((c) => c.verdict === "PASSED");
  if (passed.filter((c) => c.grouped).length >= 3) return "several criteria share one line (\"D1..D11: PASSED\")";
  if (passed.some((c) => /round-\d+\.md|verification\/round/i.test(c.evidence))) return "the evidence points to the round file itself";
  const norm = (s) => s.replace(/D\d+/g, "D").replace(/\s+/g, " ").trim().toLowerCase();
  const counts = new Map();
  // a terse "ok" is a short answer; the same sentence on every line is a loop
  for (const c of passed) if (norm(c.evidence).length >= 12) counts.set(norm(c.evidence), (counts.get(norm(c.evidence)) || 0) + 1);
  const [ev, n] = [...counts].sort((a, b) => b[1] - a[1])[0] || ["", 0];
  return n >= 3 ? `${n} criteria have the same evidence ("${ev.slice(0, 60)}")` : null;
}

/**
 * The text a round records: the verifier's own answer when its transcript can be read (the given one may only
 * agree with it), else the given text, unless it reads like a summary. → { text, source } | { error }.
 */
export function answerFor(given, own, { by = "verifier" } = {}) {
  const g = given && given.trim() ? parseVerdict(given) : null;
  if (!isSelf(by) && own && parseVerdict(own).criteria.length) {
    const diff = g && g.criteria.length ? sameVerdicts(parseVerdict(own), g) : [];
    if (diff.length) {
      return { error: `the answer you passed differs from the verifier's own (its transcript): ${diff.slice(0, 8).join("; ")}. ` +
        "Record without --file: the round is read from the verifier's transcript, verbatim." };
    }
    return { text: own, source: "transcript" };
  }
  if (!g) return { error: own ? "the verifier's last message has no \"- D<n>: PASSED | FAILED — …\" line; pass its answer with --file" : "empty answer (pass --file or pipe the verifier's answer on stdin)" };
  const why = !isSelf(by) && g.criteria.length ? transcribed(g) : null;
  if (why) {
    return { error: `this reads like a summary, not the verifier's answer: ${why}. Paste the verifier's answer verbatim — ` +
      "one line per criterion with its own evidence (command and exit, file:line) — or ask it again in the format of references/verifier.md." };
  }
  return { text: given, source: "given" };
}

/** Save the answer as the next round and apply it. Returns {ok, round, parsed, file}. */
export function record(d, text, { by = "verifier", model = "", early = false, deviation = "", subagent = null, source = "" } = {}) {
  const dir = path.join(d, VERIFICATION_DIR);
  fs.mkdirSync(dir, { recursive: true });
  const prior = readRounds(d);
  const round = (prior.at(-1)?.round || 0) + 1;
  const sc = scope(d, { early });
  const pend = readPending(d, early);
  const parsed = parseVerdict(text);
  const header = (r) => `<!-- smart-long-run · verification ${r} · by ${by}${model ? ` · model ${model}` : ""} · ${isoLocal()} -->\n\n`;
  if (!parsed.criteria.length) { // kept (nothing is lost), but it is not a round
    const stamp = isoLocal().slice(0, 19).replace(/[:T]/g, "-");
    const file = path.join(dir, `unparsed-${stamp}.md`);
    fs.writeFileSync(file, header("answer without a verdict") + String(text).trim() + "\n", "utf8");
    appendLog(d, "verification answer saved, NO VERDICT PARSED",
      `File: ${VERIFICATION_DIR}/${path.basename(file)}. The answer has no "- D<n>: PASSED | FAILED — …" lines (references/verifier.md); DONE.md and STATE.md were not changed.`);
    return { ok: false, round: null, parsed, file };
  }
  const file = path.join(dir, `round-${round}.md`);
  fs.writeFileSync(file, header(`round ${round}`) + String(text).trim() + "\n", "utf8");
  const verdicts = Object.fromEntries(parsed.criteria.map((c) => [c.id, c.verdict]));
  const carried = {};
  for (const c of sc.carry) if (!(c.id in verdicts)) { verdicts[c.id] = "PASSED"; carried[c.id] = c.from; }
  // the scope frozen when the round opened (pending.judge) wins: criteria delivered meanwhile were never asked
  const asked = Array.isArray(pend?.judge) ? pend.judge : sc.judge.map((j) => j.id);
  const missing = asked.filter((id) => !(id in verdicts));
  // a regular round that leaves criteria of its scope unjudged does not approve the run
  if (!early && missing.length && parsed.final === "APPROVED") parsed.final = "INCOMPLETE";
  // a sentence of the request not covered or not met rejects a regular round, whatever the criteria say
  // (an early round judges part of the work: what is not built yet is not a gap)
  const request = early ? [] : parsed.request || [];
  if (request.length) parsed.final = "REJECTED";
  // the wording each criterion had when this round judged it: a corrected provisional criterion needs a round on the new one
  const byId = new Map(parseDone(d).map((c) => [c.id, c.hash]));
  const hashes = Object.fromEntries(parsed.criteria.filter((c) => byId.has(c.id)).map((c) => [c.id, byId.get(c.id)]));
  const rec = {
    round, by, model: model || undefined, at: isoLocal(), ...(pend ? { started: pend.started } : {}),
    // an early round judges part of the work: it can reject, never approve the run
    final: early ? (parsed.failed.length ? "REJECTED" : "PARTIAL") : parsed.final, failed: parsed.failed,
    verdicts, hashes, ...(Object.keys(carried).length ? { carried } : {}), ...(missing.length ? { missing } : {}),
    ...(request.length ? { request } : {}),
    ...(early ? { early: true, ...(sc.orphans?.length ? { orphans: sc.orphans } : {}) } : {}),
    ...(deviation ? { deviation } : {}), ...(subagent ? { subagent } : {}), ...(source ? { source } : {}),
    file: `${VERIFICATION_DIR}/round-${round}.md`,
  };
  fs.appendFileSync(path.join(dir, INDEX), JSON.stringify(rec) + "\n", "utf8");
  const flip = applyToDone(d, rec, parsed);
  if (!early) {
    applyToState(d, rec); // early: the run is still executing; the round limit counts regular rounds only
    snapPhase(d);
  }
  fs.rmSync(path.join(dir, PENDING), { force: true });
  if (deviation) appendLog(d, `deviation: verification round ${round} by self-check`, `- why: ${deviation}`);
  const body = [`By: ${by}${model ? ` (${model})` : ""}${subagent ? ` · confirmed: ${subagent.provider} ${subagent.id.slice(0, 8)}` : ""}` +
    `${source === "transcript" ? " · answer read from its transcript" : ""} · ${parsed.criteria.length} criteria judged` +
    (Object.keys(carried).length ? ` · ${Object.keys(carried).length} carried over` : "") + ` · full answer: ${rec.file}`];
  const ran = verifierRuns(d, pend, prior);
  if (ran) body.push(`- ${ran}`);
  if (missing.length) body.push(`- not judged although in scope: ${missing.join(", ")}`);
  for (const g of request) body.push(`- request not covered or not met: ${g.slice(0, 300)}`);
  for (const c of parsed.criteria) if (c.verdict !== "PASSED") body.push(`- ${c.id}: ${c.verdict.replace("_", " ")} — ${c.evidence.slice(0, 400)}`);
  appendLog(d, `${early ? "early " : ""}verification round ${round} — ${rec.final}${rec.failed.length ? ` (${rec.failed.join(", ")})` : ""}`, body.join("\n"));
  return { ok: true, round, parsed, file, rec, missing, flipped: flip.flipped, notFlipped: flip.notFlipped };
}

// ---------- contract round (gate: assumed) ----------

const CONTRACT_JSON = "contract.json";
const WEAK_HEAD_RE = /^#+\s*(weak criteria|crit[ée]rios fracos)/i;

/** The contract round on record, or null. */
export function readContract(d) {
  try {
    return JSON.parse(readText(path.join(d, VERIFICATION_DIR, CONTRACT_JSON)));
  } catch {
    return null;
  }
}

/** "## Request × result" and "## Weak criteria" of a contract round → { request: [...], weak: [...] }, or null without the request section. */
export function parseContract(text) {
  const t = String(text || "");
  if (!t.split(/\r?\n/).some((l) => REQUEST_HEAD_RE.test(l))) return null;
  const weak = [];
  let inWeak = false;
  for (const line of t.split(/\r?\n/)) {
    if (/^#+\s/.test(line)) {
      inWeak = WEAK_HEAD_RE.test(line);
      continue;
    }
    if (inWeak) {
      const g = requestGap(line); // same bullets: "none" means nothing
      if (g) weak.push(g);
    }
  }
  return { request: parseVerdict(t).request, weak };
}

/** The subagent that reviewed the contract: the latest one whose description says "contract", or null. */
export function contractReviewer(u) {
  return [...(u?.subagents || [])].filter((r) => /contract|contrato/i.test(`${r.description || ""} ${r.type || ""}`))
    .sort((a, b) => (b.start ?? 0) - (a.start ?? 0))[0] || null;
}

/**
 * Record the contract round: with gate: assumed nobody but its author read the contract, so before any step a verifier
 * reads REQUEST.md, SPEC.md and DONE.md and lists the request sentences no criterion decides and the criteria a stub
 * would pass (references/verifier.md). Writes verification/contract.md (verbatim) and contract.json; guard.mjs holds DONE
 * on a run sealed with gate: assumed until this exists.
 */
export function recordContract(d, text, { by = "verifier", model = "", deviation = "", subagent = null, source = "" } = {}) {
  const parsed = parseContract(text);
  if (!parsed) return { ok: false, error: "the answer has no \"## Request × result\" section (references/verifier.md, contract round)" };
  const dir = path.join(d, VERIFICATION_DIR);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "contract.md"), `<!-- smart-long-run · contract round · by ${by}${model ? ` · model ${model}` : ""} · ${isoLocal()} -->\n\n${String(text).trim()}\n`, "utf8");
  const rec = { at: isoLocal(), by, ...(model ? { model } : {}), request: parsed.request, weak: parsed.weak,
    ...(deviation ? { deviation } : {}), ...(subagent ? { subagent } : {}), ...(source ? { source } : {}), file: `${VERIFICATION_DIR}/contract.md` };
  fs.writeFileSync(path.join(dir, CONTRACT_JSON), JSON.stringify(rec, null, 1) + "\n", "utf8");
  const body = [`By: ${by}${model ? ` (${model})` : ""}${subagent ? ` · confirmed: ${subagent.provider} ${String(subagent.id).slice(0, 8)}` : ""} · full answer: ${rec.file}`,
    ...parsed.request.map((g) => `- request not decided by any criterion: ${g.slice(0, 300)}`),
    ...parsed.weak.map((w) => `- weak criterion: ${w.slice(0, 300)}`)];
  appendLog(d, `contract round — ${parsed.request.length} request gap(s), ${parsed.weak.length} weak criteria`, body.join("\n"));
  if (deviation) appendLog(d, "deviation: contract round by self-check", `- why: ${deviation}`);
  return { ok: true, rec };
}

function readStdin() {
  try {
    return fs.readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

function main(argv) {
  const [action, ...rest] = argv;
  let a;
  let pos;
  try {
    ({ opts: a, positionals: pos } = parseArgs(rest, {
      "--file": { name: "file", type: "string" },
      "--by": { name: "by", type: "string", default: "verifier" },
      "--model": { name: "model", type: "string", default: "" },
      "--json": { name: "json", type: "bool" },
      "--full": { name: "full", type: "bool" },
      "--early": { name: "early", type: "bool" },
      "--deviation": { name: "deviation", type: "string", default: "" },
    }));
  } catch (e) {
    console.error(`verification.mjs: ${e.message}`);
    return 2;
  }
  if (!["record", "list", "show", "scope", "contract"].includes(action)) {
    console.log("usage: node verification.mjs record [dir] [--file answer.md] [--by verifier|self-check] [--model m]\n" +
      "       node verification.mjs list [dir] [--json]\n       node verification.mjs show [dir] [round]");
    return 1;
  }
  const roundArg = action === "show" && pos.length && /^\d+$/.test(pos.at(-1)) ? +pos.pop() : null;
  const d = findStateDir(pos[0] || process.cwd());
  if (!d) {
    console.log("no long-run state (.longrun/…/STATE.md) here or above");
    return 1;
  }
  if (action === "scope") {
    const s = scope(d, { full: a.full, early: a.early });
    if (!a.early) s.review = pendingReview(d);
    if (s.judge.length) markPending(d, !!a.early, s.judge.map((j) => j.id));
    // a regular round starts: its time is verification, not the rework that came before (e2e-flows and
    // all-tests-green logged round 2's verifier as 10–27 min of "rework" — STATE stayed at the rejected round's phase)
    if (s.judge.length && !a.early) setPhase(d, "verification");
    const judged = new Set(s.judge.map((j) => j.id));
    s.weak = weakCriteria(d).filter((w) => judged.has(w.id));
    const lines = scopeText(s);
    if (s.weak.length && s.judge.length) {
      lines.push("  Tell the verifier — these commands can pass without proving the criterion; judge what each criterion says:",
        ...s.weak.map((w) => `    - ${w.id}: ${w.why}`));
    }
    if (s.judge.length) {
      try { // the verifier's model for this round: the strongest that did the judged work (models.verifier: match)
        const v = verifierModel(d, s.judge.map((j) => j.id));
        s.verifier_model = v.model;
        lines.push(`  Verifier model: ${v.model} (${v.why}) — spawn it with model: "${v.model}"; a weaker or stronger one is refused.`);
      } catch {
        /* the model hint is a bonus: never break the scope */
      }
    }
    console.log(a.json ? JSON.stringify(s, null, 2) : lines.join("\n"));
    return 0;
  }
  if (action === "contract") {
    const given = a.file ? readText(path.resolve(a.file)) : process.stdin.isTTY ? "" : readStdin();
    let who = { ok: true };
    let own = null;
    if (isSelf(a.by)) {
      who = admit(d, { by: a.by, deviation: a.deviation });
    } else {
      let u = null;
      try {
        u = measure(d);
      } catch {
        u = null;
      }
      if (transcriptsReadable(u)) {
        const r = contractReviewer(u);
        if (!r) {
          who = { ok: false, error: "no subagent described as a contract review ran in this run's sessions — spawn the verifier with the contract-round prompt " +
            "(references/verifier.md; description \"contract review\"), or, only where spawning is impossible here, `--by self-check --deviation \"why\"`" };
        } else {
          who = { ok: true, model: r.model || "", subagent: { provider: r.provider || "", id: String(r.id || "") } };
          own = verifierAnswer(r.provider, r.file);
        }
      }
    }
    if (!who.ok) {
      console.error(`verification.mjs contract: ${who.error}`);
      return 3;
    }
    const text = own && parseContract(own) ? own : given;
    const r = recordContract(d, text, { by: a.by, model: a.model || who.model || "", deviation: who.deviation || "", subagent: who.subagent || null,
      source: text === own ? "transcript" : "given" });
    if (!r.ok) {
      console.error(`verification.mjs contract: ${r.error}`);
      return 1;
    }
    console.log(`[verification] contract round recorded (${r.rec.file}): ${r.rec.request.length} request gap(s), ${r.rec.weak.length} weak criteria`);
    for (const g of r.rec.request) console.log(`  - request not decided by any criterion: ${g.slice(0, 200)}`);
    for (const w of r.rec.weak) console.log(`  - weak criterion: ${w.slice(0, 200)}`);
    if (r.rec.request.length || r.rec.weak.length) console.log("  Fold each into SPEC.md / DONE.md now, before the first step (new or stricter criteria stay (provisional)).");
    return 0;
  }
  if (action === "record") {
    const given = a.file ? readText(path.resolve(a.file)) : process.stdin.isTTY ? "" : readStdin();
    const ok = admit(d, { by: a.by, deviation: a.deviation, early: !!a.early });
    if (!ok.ok) {
      console.error(`verification.mjs record: ${ok.error}`);
      return 3;
    }
    const own = verifierAnswer(ok.subagent?.provider, ok.transcript);
    const ans = answerFor(given, own, { by: a.by });
    if (ans.error) {
      console.error(`verification.mjs record: ${ans.error}`);
      return given.trim() || own ? 3 : 2;
    }
    const text = ans.text;
    const r = record(d, text, { by: a.by, model: a.model || ok.model || "", early: !!a.early, deviation: ok.deviation || "",
      subagent: ok.subagent || null, source: ans.source });
    const rel = path.relative(process.cwd(), r.file) || r.file;
    if (!r.ok) {
      console.log(`[verification] answer saved to ${rel}, but no "- D<n>: PASSED | FAILED — …" line was found: nothing applied. Ask the verifier for the format in references/verifier.md and record again.`);
      return 1;
    }
    const p = r.parsed;
    console.log(`[verification] round ${r.round}: ${p.final}` + (p.failed.length ? ` (${p.failed.join(", ")})` : "") +
      ` — ${p.criteria.length} criteria judged` + (r.rec.carried ? `, ${Object.keys(r.rec.carried).length} carried over` : "") + `, saved to ${rel}`);
    if (ans.source === "transcript") console.log("  answer read from the verifier's own transcript, verbatim");
    for (const g of r.rec.request || []) console.log(`  ⚠ request not covered or not met: ${g.slice(0, 200)} — give it a criterion; the round is REJECTED until a new one finds none`);
    if (r.missing.length) console.log(`  ⚠ in scope but not judged: ${r.missing.join(", ")} — the round does not approve the run (INCOMPLETE): ask the verifier for them and record again`);
    if (r.flipped.length) console.log(`  DONE.md: ${r.flipped.join(", ")} [!] → [x] (judged PASSED, evidence agrees)`);
    for (const n of r.notFlipped) console.log(`  DONE.md: ${n.id} stays [!] — judged PASSED but ${n.why}`);
    for (const l of budgetLines(d, r.rec, p.failed)) console.log(l);
    return 0;
  }
  const rounds = readRounds(d);
  if (action === "list") {
    if (a.json) console.log(JSON.stringify(rounds, null, 2));
    else if (!rounds.length) console.log("no verification round recorded yet");
    else for (const r of rounds) console.log(`round ${r.round}  ${String(r.at).slice(0, 16).replace("T", " ")}  ${r.by.padEnd(10)}  ${r.final}${r.failed.length ? ` (${r.failed.join(", ")})` : ""}`);
    return 0;
  }
  const n = roundArg ?? rounds.at(-1)?.round;
  const t = n ? roundText(d, n) : null;
  if (!t) {
    console.log(n ? `no round ${n}` : "no verification round recorded yet");
    return 1;
  }
  console.log(t);
  return 0;
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
