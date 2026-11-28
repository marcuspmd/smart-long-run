#!/usr/bin/env node
/**
 * Record each round of independent verification, in full, and apply its verdict.
 *
 * Usage:
 *   node verification.mjs record [dir] [--file <answer.md>] [--by verifier|self-check] [--model <m>]
 *        (without --file the verifier's answer is read from stdin)
 *   node verification.mjs list [dir] [--json]
 *   node verification.mjs show [dir] [<round>]
 *   node verification.mjs scope [dir] [--full] [--json]   which criteria the next round judges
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
 * `record` fills the carried verdicts in, so the latest round always holds every criterion.
 *
 * guard.mjs reads these rounds: a criterion marked [x] that the latest round FAILED, and a run with
 * every criterion [x] and no round recorded, are blocking findings until a new round approves.
 * Node.js 18+, built-in modules only.
 */
import fs from "node:fs";
import path from "node:path";
import { fmtLocal, isFile, isMain, isoLocal, parseArgs, readText } from "./lib.mjs";
import { projectRoot } from "./config_get.mjs";
import { findStateDir } from "./statedir.mjs";
import { parseDone } from "./state.mjs";
import { changedFiles } from "./plan.mjs";
import { globRe } from "./waves.mjs";

export const VERIFICATION_DIR = "verification";
const INDEX = "rounds.jsonl";

const WORDS = {
  PASSED: "PASSED", PASS: "PASSED", PASSOU: "PASSED", APROVADO: "PASSED", OK: "PASSED",
  FAILED: "FAILED", FAIL: "FAILED", FALHOU: "FAILED", REPROVADO: "FAILED", FALHA: "FAILED",
  "NOT VERIFIABLE": "NOT_VERIFIABLE", NOT_VERIFIABLE: "NOT_VERIFIABLE", "NÃO VERIFICÁVEL": "NOT_VERIFIABLE",
  "NAO VERIFICAVEL": "NOT_VERIFIABLE", "NÃO VERIFICAVEL": "NOT_VERIFIABLE",
};
const VERDICT_RE = /^\s*(?:[-*+]\s*)?(?:\*\*)?(D\d+)(?:\*\*)?\s*(?:\([^)]*\)\s*)?[:—–-]\s*(?:\*\*)?(NOT[ _]VERIFIABLE|N[ÃA]O VERIFIC[ÁA]VEL|PASSED|PASSOU|PASS|APROVADO|FAILED|FALHOU|FAIL|FALHA|REPROVADO|OK)\b(?:\*\*)?\s*(?:[—–:-]\s*)?(.*)$/i;
const FINAL_HEAD_RE = /^#+\s*(final verdict|veredito final|veredicto final)/i;
const FINAL_RE = /\b(APPROVED|REJECTED|APROVADO|REPROVADO|REJEITADO)\b/i;

/** { criteria: [{id, verdict, evidence}], final: 'APPROVED' | 'REJECTED' | null, failed: [ids] } */
export function parseVerdict(text) {
  const byId = new Map();
  let final = null;
  let inFinal = false;
  for (const line of String(text || "").split(/\r?\n/)) {
    if (/^#+\s/.test(line)) inFinal = FINAL_HEAD_RE.test(line);
    const m = line.match(VERDICT_RE);
    if (m && !inFinal) {
      const verdict = WORDS[m[2].toUpperCase().replace(/\s+/g, " ")] || "FAILED";
      byId.set(m[1].toUpperCase(), { id: m[1].toUpperCase(), verdict, evidence: m[3].trim() });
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
  return { criteria, final, failed };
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
const TOOLING = /^(\.agents|\.ai|\.claude|\.gemini|\.codex)\//;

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
export function scope(d, { full = false } = {}) {
  const rounds = readRounds(d);
  const last = rounds.at(-1);
  const crits = parseDone(d);
  const round = (last?.round || 0) + 1;
  const all = (why) => ({ full: true, round, judge: crits.map((c) => ({ id: c.id, why })), carry: [], changed: [], why });
  if (!last) return all("first round");
  if (full) return all("--full");
  const since = Date.parse(last.at) || 0;
  const changed = changedFiles(d).filter((f) => {
    if (f.status === "D") return true;
    try {
      return fs.statSync(path.join(projectRoot(d), f.path)).mtimeMs >= since - 1000;
    } catch {
      return true;
    }
  }).map((f) => f.path).filter((f) => !TOOLING.test(f));
  const owned = (f) => crits.some((c) => c.files.some((g) => globRe(g).test(f)));
  // a file outside every `files:` glob still belongs to the criteria of the step that built it (LOG.md "step done")
  const built = builtBy(d);
  const ids = new Set(crits.map((c) => c.id));
  const adopted = new Map(); // criterion → files it adopts
  const orphans = changed.filter((f) => !owned(f)).filter((f) => {
    const cs = (built.get(f) || []).filter((id) => ids.has(id));
    for (const id of cs) adopted.set(id, [...(adopted.get(id) || []), f]);
    return !cs.length;
  });
  const res = all(`changed outside every criterion's files: ${orphans.slice(0, 5).join(", ")}${orphans.length > 5 ? ` (+${orphans.length - 5})` : ""}`);
  if (orphans.length) return { ...res, changed };
  // the latest verdict of each criterion, and the round it came from
  const seen = new Map();
  for (const r of rounds) for (const [id, v] of Object.entries(r.verdicts || {})) seen.set(id, { v, from: (r.carried || {})[id] || r.round });
  const judge = [];
  const carry = [];
  for (const c of crits) {
    const s = seen.get(c.id);
    const mine = [...changed.filter((f) => c.files.some((g) => globRe(g).test(f))), ...(adopted.get(c.id) || [])];
    if (!s) judge.push({ id: c.id, why: "not judged yet" });
    else if (s.v !== "PASSED") judge.push({ id: c.id, why: `${s.v.replace("_", " ")} in round ${last.round}` });
    else if (mine.length) judge.push({ id: c.id, why: `files changed: ${mine.slice(0, 3).join(", ")}${mine.length > 3 ? ` (+${mine.length - 3})` : ""}` });
    else if (!c.files.length && changed.length && !c.command) judge.push({ id: c.id, why: "no files: (end to end) and something changed" });
    else carry.push({ id: c.id, from: s.from, command: c.command || "" });
  }
  return { full: false, round, judge, carry, changed, why: "incremental" };
}

/** The lines `scope` prints, for the main session and the verifier's prompt. */
export function scopeText(s) {
  if (s.full) return [`[verification] round ${s.round} judges all ${s.judge.length} criteria (${s.why}).`];
  if (!s.judge.length) return [`[verification] round ${s.round}: nothing changed since round ${s.round - 1} and every criterion passed — no new round needed.`];
  const cmds = s.carry.filter((c) => c.command).map((c) => c.id);
  return [
    `[verification] round ${s.round} judges ${s.judge.length} of ${s.judge.length + s.carry.length} criteria (incremental):`,
    ...s.judge.map((j) => `  - ${j.id} — ${j.why}`),
    ...(s.carry.length ? [`  carried over (PASSED, files untouched since): ${s.carry.map((c) => `${c.id} (round ${c.from})`).join(", ")}`] : []),
    ...(s.changed.length ? [`  changed since round ${s.round - 1}: ${s.changed.slice(0, 12).join(", ")}${s.changed.length > 12 ? ` (+${s.changed.length - 12})` : ""}`] : []),
    `  Tell the verifier: judge only ${s.judge.map((j) => j.id).join(", ")} in full; for end-to-end criteria focus on the flows the changed files touch.` +
      (cmds.length ? ` For the carried ones, only re-run their commands as a regression check (\`verify.mjs <state_dir> ${cmds.join(" ")}\`) — no review; one that fails is FAILED.` : ""),
  ];
}

const CRIT_LINE = /^(\s*-\s*\[)([ xX!?])(\]\s*)(D\d+)\b(.*)$/;

function applyToDone(d, rec, parsed) {
  const f = path.join(d, "DONE.md");
  if (!isFile(f)) return;
  const verdicts = new Map(parsed.criteria.map((c) => [c.id, c]));
  const lines = readText(f).split("\n");
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(CRIT_LINE);
    if (!m) continue;
    const v = verdicts.get(m[4].toUpperCase());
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
}

function applyToState(d, rec) {
  const f = path.join(d, "STATE.md");
  if (!isFile(f)) return;
  const set = (text, key, value) => {
    const re = new RegExp(`^(\\s*${key}\\s*:\\s*)([^#\\n]*?)(\\s*(?:#.*)?)$`, "m");
    return re.test(text) ? text.replace(re, (_, a, _v, c) => `${a}${value}${c}`) : text;
  };
  let t = readText(f);
  t = set(t, "verification_round", rec.round);
  t = set(t, "phase", rec.final === "APPROVED" ? "verification" : "rework");
  t = set(t, "updated", fmtLocal());
  fs.writeFileSync(f, t, "utf8");
}

function appendLog(d, title, body) {
  const f = path.join(d, "LOG.md");
  if (!isFile(f)) return;
  fs.appendFileSync(f, `\n## ${fmtLocal()} — ${title}\n${body ? body + "\n" : ""}`, "utf8");
}

/** Save the answer as the next round and apply it. Returns {ok, round, parsed, file}. */
export function record(d, text, { by = "verifier", model = "" } = {}) {
  const dir = path.join(d, VERIFICATION_DIR);
  fs.mkdirSync(dir, { recursive: true });
  const round = (readRounds(d).at(-1)?.round || 0) + 1;
  const sc = scope(d);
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
  const missing = sc.judge.map((j) => j.id).filter((id) => !(id in verdicts));
  const rec = {
    round, by, model: model || undefined, at: isoLocal(), final: parsed.final, failed: parsed.failed,
    verdicts, ...(Object.keys(carried).length ? { carried } : {}), ...(missing.length ? { missing } : {}),
    file: `${VERIFICATION_DIR}/round-${round}.md`,
  };
  fs.appendFileSync(path.join(dir, INDEX), JSON.stringify(rec) + "\n", "utf8");
  applyToDone(d, rec, parsed);
  applyToState(d, rec);
  const body = [`By: ${by}${model ? ` (${model})` : ""} · ${parsed.criteria.length} criteria judged` +
    (Object.keys(carried).length ? ` · ${Object.keys(carried).length} carried over` : "") + ` · full answer: ${rec.file}`];
  if (missing.length) body.push(`- not judged although in scope: ${missing.join(", ")}`);
  for (const c of parsed.criteria) if (c.verdict !== "PASSED") body.push(`- ${c.id}: ${c.verdict.replace("_", " ")} — ${c.evidence.slice(0, 400)}`);
  appendLog(d, `verification round ${round} — ${rec.final}${rec.failed.length ? ` (${rec.failed.join(", ")})` : ""}`, body.join("\n"));
  return { ok: true, round, parsed, file, rec, missing };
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
    }));
  } catch (e) {
    console.error(`verification.mjs: ${e.message}`);
    return 2;
  }
  if (!["record", "list", "show", "scope"].includes(action)) {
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
    const s = scope(d, { full: a.full });
    console.log(a.json ? JSON.stringify(s, null, 2) : scopeText(s).join("\n"));
    return 0;
  }
  if (action === "record") {
    const text = a.file ? readText(path.resolve(a.file)) : readStdin();
    if (!text.trim()) {
      console.error("verification.mjs: empty answer (pass --file or pipe the verifier's answer on stdin)");
      return 2;
    }
    const r = record(d, text, { by: a.by, model: a.model });
    const rel = path.relative(process.cwd(), r.file) || r.file;
    if (!r.ok) {
      console.log(`[verification] answer saved to ${rel}, but no "- D<n>: PASSED | FAILED — …" line was found: nothing applied. Ask the verifier for the format in references/verifier.md and record again.`);
      return 1;
    }
    const p = r.parsed;
    console.log(`[verification] round ${r.round}: ${p.final}` + (p.failed.length ? ` (${p.failed.join(", ")})` : "") +
      ` — ${p.criteria.length} criteria judged` + (r.rec.carried ? `, ${Object.keys(r.rec.carried).length} carried over` : "") + `, saved to ${rel}`);
    if (r.missing.length) console.log(`  ⚠ in scope but not judged: ${r.missing.join(", ")} — ask the verifier for them and record again`);
    if (p.failed.length) console.log(`  DONE.md: ${p.failed.join(", ")} → [!]; STATE.md: phase rework, verification_round ${r.round}`);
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
