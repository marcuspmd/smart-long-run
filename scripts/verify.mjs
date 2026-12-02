#!/usr/bin/env node
/**
 * Run the done criteria whose `verify:` is a command, and keep a record of what really happened.
 *
 * Usage:
 *   node verify.mjs [dir] [D1 D4 …] [--timeout <seconds>] [--json]
 *   node verify.mjs [dir] --lint        check every command criterion parses, run nothing (before the gate)
 *   node verify.mjs [dir] [D…] --verifier   the verifier's own run, while its round is open
 *
 * A criterion is machine-checkable when its verify text starts with a backticked command:
 *     - [ ] D4 — full suite passes | verify: `npm test` exits 0 | attempts: 0
 * The command runs from the project root (one at a time) and passes on exit code 0. Every run is
 * appended to <state dir>/evidence.jsonl — id, the criterion's fingerprint, command, exit code,
 * duration, time and the tail of the output. `guard.mjs check` (and through it the stop hook and
 * the report) only accepts a `[x]` on such a criterion when its latest record passed.
 * Other criteria ("open README.md and …", a measurement) are listed as manual: verify them
 * yourself and through the independent verifier.
 *
 * This script never edits DONE.md: mark `[x]` / `[!]` from its output. Each run appends one entry to
 * LOG.md (what ran, pass/fail, time), so the diary shows every verification without the agent writing it.
 * Timeout per command: --timeout, else config verification.command_timeout, else 900 s.
 * While a regular verification round is open (`verification.mjs scope` ran, `record` not yet) the main session
 * does not re-run the heavy commands (last run ≥ 60 s): the verifier is running them. all-tests-green: the main
 * session ran `npm run test:all` while the verifier ran it too — 1010 s instead of ~380 s, and the same work twice.
 * The verifier passes --verifier; --force runs them anyway.
 * Exit code: 0 when every command run passed, 1 otherwise.
 * Node.js 18+, built-in modules only.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { get as cfgGet, projectRoot } from "./config_get.mjs";
import { collect as collectArtifacts } from "./evidence.mjs";
import { EVIDENCE_FILE, latestEvidence } from "./guard.mjs";
import { fmtLocal, isFile, isMain, isoLocal, parseArgs } from "./lib.mjs";
import { parseDone, verifyLint } from "./state.mjs";
import { findStateDir } from "./statedir.mjs";

const TAIL = 2000;
export const HEAVY_S = 60;
const OPEN_ROUND_MAX_MS = 3 * 60 * 60 * 1000; // an open round older than this was abandoned: do not hold on to it

/** The regular verification round in progress ({started}), or null — early rounds run beside execution by design. */
export function openRound(d, now = Date.now()) {
  try {
    const p = JSON.parse(fs.readFileSync(path.join(d, "verification", "pending.json"), "utf8"));
    const t = Date.parse(p.started || "");
    return !p.early && t && now - t < OPEN_ROUND_MAX_MS ? p : null;
  } catch {
    return null;
  }
}

/** The command criteria among `crits` whose last recorded run took HEAVY_S or more. */
export function heavy(d, crits) {
  const ev = latestEvidence(d);
  return crits.filter((c) => c.command && (ev.get(c.id)?.duration_s || 0) >= HEAVY_S);
}

const REPEAT = /\b(twice|two times|again|duas vezes|segunda vez|repetid[ao]s?|\d+\s*(?:x|vezes|times))\b/i;
const INSPECT = /^\s*(?:!\s*)?(?:node\s+-e|python3?\s+-c|grep\b|test\b|ls\b|cat\b|jq\b|wc\b|stat\b|\[)/;
const BEHAVIOUR = /\b(reprova|rejeita|recusa|rejects?|refuses?|fails?|falha|roda|runs?|passa|passes|retorna|returns?|responde|responds?|bloqueia|blocks?)\b/i;
const RUNS_SCRIPT = /^\s*(?:node|python3?|bash|sh|tsx|ts-node|npx\s+(?:tsx|ts-node))\s+((?:\.\/)?[\w.@-]+(?:\/[\w.@-]+)*\.(?:js|mjs|cjs|ts|py|sh))\b/;

/**
 * Why a command criterion may pass without proving what it says — warnings for the gate (`--lint`) and for the
 * verifier (`verification.mjs scope`), never failures. From the avizo runs: "e2e passes, repeated a second time"
 * checked by one run; "check-e2e-baseline rejects any failure" checked by `node -e` reading a JSON list; D8/D9
 * decided by tools/check-e2e-baseline.js, a checker the run itself wrote.
 */
export function weakCriterion(c, root, tracked = null) {
  const out = [];
  const cmd = String(c.command || "");
  if (!cmd) return out;
  const text = String(c.text || "");
  if (REPEAT.test(text)) {
    const head = cmd.split(/\s*(?:&&|;|\|\|)\s*/)[0].trim();
    if (head && cmd.split(head).length - 1 < 2 && !/\bfor\b|\bseq\b|--repeat|--runs|repeat-each/.test(cmd)) {
      out.push(`the criterion says it repeats ("${text.match(REPEAT)[0]}") but the command runs once — repeat it in the command (\`${head} && ${head}\`)`);
    }
  }
  if (INSPECT.test(cmd) && BEHAVIOUR.test(text)) {
    out.push(`the command inspects a file (\`${cmd.slice(0, 40)}…\`) while the criterion names a behaviour ("${text.match(BEHAVIOUR)[0]}") — run the behaviour, or say in the criterion that it is a content check`);
  }
  const script = cmd.match(RUNS_SCRIPT)?.[1];
  if (script && !/^\.?\/?(?:\.agents|\.claude|\.codex|\.gemini)\//.test(script)) {
    const isTracked = tracked ? tracked(script) : spawnSync("git", ["ls-files", "--error-unmatch", script], { cwd: root, encoding: "utf8" }).status === 0;
    if (!isTracked) out.push(`decided by ${script}, a checker this run writes (not in git) — the verifier must read it and judge whether it checks what the criterion says`);
  }
  return out;
}

const UI_FILES = /\.(tsx|jsx|vue|svelte|astro|html|css|scss|less)\b|(^|\/)(components|pages|screens|views)\//i;
const SHOWS = /screenshot|captura|\bprints?\b|evidence\.mjs|screen recording|gravação/i;

/** Why the contract would end with nothing to look at: it touches a screen and no criterion asks for screenshots. */
export function unseenUi(crits) {
  const ui = crits.filter((c) => (c.files || []).some((f) => UI_FILES.test(f) && !/(__tests__|\.test\.|\.spec\.)/.test(f)));
  if (!ui.length || crits.some((c) => SHOWS.test(`${c.text} ${c.verify || ""}`))) return null;
  return `${ui.map((c) => c.id).join(", ")} touch(es) a screen and no criterion asks for screenshots — add a manual one: screenshots of the real app (each changed state, one narrow width), attached with evidence.mjs`;
}

/** [{id, why}] for every command criterion of the run. */
export function weakCriteria(d) {
  const root = projectRoot(d);
  return parseDone(d).flatMap((c) => weakCriterion(c, root).map((why) => ({ id: c.id, why })));
}

/**
 * Variables of the project's .env files that this shell overrides: the command's result depends on them and the
 * command text does not show it (gia: D11 passed only with ADMIN_UI_DIR="" exported in the shell).
 * Values are never recorded (secrets) — only that one is empty or set.
 */
export function shellOverrides(root, environ = process.env) {
  const out = new Map();
  for (const name of [".env", ".env.local"]) {
    const f = path.join(root, name);
    if (!isFile(f)) continue;
    for (const line of fs.readFileSync(f, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=\s*(.*)$/);
      if (!m || environ[m[1]] === undefined) continue;
      const file = m[2].trim().replace(/^(["'])(.*)\1$/, "$2");
      if (environ[m[1]] === file) out.delete(m[1]);
      else out.set(m[1], environ[m[1]] === "" ? `${m[1]}=""` : `${m[1]}=<set in the shell>`);
    }
  }
  return [...out.values()];
}

/** Run one criterion's command and append the record. Returns the record. */
export function runCriterion(d, c, { timeoutS = 900 } = {}) {
  const root = projectRoot(d);
  const t0 = Date.now();
  const r = spawnSync(c.command, { shell: true, cwd: root, encoding: "utf8", timeout: timeoutS * 1000,
    maxBuffer: 64 * 1024 * 1024, env: { ...process.env, LONGRUN_RUN: d } });
  const timedOut = r.error?.code === "ETIMEDOUT" || (r.status === null && r.signal);
  const output = `${r.stdout || ""}${r.stderr || ""}` + (r.error && !timedOut ? `\n${r.error.message}` : "");
  const rec = {
    id: c.id, hash: c.hash, cmd: c.command,
    exit: timedOut ? 124 : r.status ?? 1,
    timed_out: !!timedOut || undefined,
    duration_s: Math.round((Date.now() - t0) / 100) / 10,
    at: isoLocal(),
    tail: output.slice(-TAIL),
  };
  const overrides = shellOverrides(root);
  if (overrides.length) rec.shell_env = overrides;
  // what an e2e command left behind (screenshots, videos, an HTML report) becomes visual evidence
  try {
    const arts = collectArtifacts(d, c.id, t0);
    if (arts.length) rec.artifacts = arts.map((x) => x.file);
  } catch {
    /* evidence is a bonus: never fail the verification over it */
  }
  fs.appendFileSync(path.join(d, EVIDENCE_FILE), JSON.stringify(rec) + "\n", "utf8");
  return rec;
}

/** One LOG.md entry for a verify run: the summary line, then one line per criterion. */
export function logRun(d, results, failed) {
  const f = path.join(d, "LOG.md");
  const cmds = results.filter((r) => r.kind === "command");
  if (!cmds.length || !isFile(f)) return;
  const bad = cmds.filter((r) => r.record.exit !== 0).map((r) => `${r.record.id} (exit ${r.record.exit})`);
  const lines = cmds.map(({ record: e }) => `- ${e.id} ${e.exit === 0 ? "PASS" : "FAIL"} ${e.duration_s}s — \`${e.cmd}\`${e.shell_env ? ` · shell overrides .env: ${e.shell_env.join(" ")}` : ""}`);
  const manual = results.filter((r) => r.kind === "manual").map((r) => r.id);
  if (manual.length) lines.push(`- manual (not run): ${manual.join(", ")}`);
  const title = `verify.mjs: ${cmds.length - failed}/${cmds.length} passed` + (bad.length ? ` — failed: ${bad.join(", ")}` : "");
  try {
    fs.appendFileSync(f, `\n## ${fmtLocal()} — ${title}\n${lines.join("\n")}\n`, "utf8");
  } catch {
    /* the log is a convenience: never fail the verification over it */
  }
}

/** { results: [{id, kind: 'command' | 'manual', record?}], failed } */
export function verify(d, ids = [], opts = {}) {
  const want = new Set(ids.map((x) => x.toUpperCase()));
  const crits = parseDone(d).filter((c) => !want.size || want.has(c.id.toUpperCase()));
  const results = [];
  let failed = 0;
  for (const c of crits) {
    if (!c.command) {
      results.push({ id: c.id, kind: "manual", verify: c.verify });
      continue;
    }
    const record = runCriterion(d, c, opts);
    if (record.exit !== 0) failed++;
    results.push({ id: c.id, kind: "command", record });
  }
  return { results, failed };
}

function main(argv) {
  let a;
  let pos;
  try {
    ({ opts: a, positionals: pos } = parseArgs(argv, {
      "--timeout": { name: "timeout", type: "string" },
      "--json": { name: "json", type: "bool" },
      "--lint": { name: "lint", type: "bool" },
      "--verifier": { name: "verifier", type: "bool" },
      "--force": { name: "force", type: "bool" },
    }));
  } catch (e) {
    console.error(`verify.mjs: ${e.message}`);
    return 2;
  }
  const ids = pos.filter((x) => /^D\d+$/i.test(x));
  const d = findStateDir(pos.find((x) => !/^D\d+$/i.test(x)) || process.cwd());
  if (!d) {
    console.log("no long-run state (.longrun/…/STATE.md) here or above");
    return 1;
  }
  const lint = parseDone(d).filter((c) => !ids.length || ids.includes(c.id.toUpperCase()))
    .map((c) => ({ id: c.id, why: verifyLint(c.verify) })).filter((x) => x.why);
  if (a.lint) {
    for (const x of lint) console.log(`${x.id}  BROKEN   ${x.why}`);
    for (const x of weakCriteria(d).filter((w) => !ids.length || ids.includes(w.id.toUpperCase()))) console.log(`${x.id}  WEAK     ${x.why}`);
    const unseen = ids.length ? null : unseenUi(parseDone(d));
    if (unseen) console.log(`UI   WEAK     ${unseen}`);
    console.log(lint.length ? `verify --lint: ${lint.length} criterion(s) would not run as written — fix them before the gate` : "verify --lint: every command criterion parses");
    return lint.length ? 1 : 0;
  }
  for (const x of lint) console.log(`⚠ ${x.id}: ${x.why}`);
  let timeoutS = parseInt(a.timeout || cfgGet("verification.command_timeout", projectRoot(d), null) || 900, 10);
  if (!(timeoutS > 0)) timeoutS = 900;
  const round = !a.verifier && !a.force ? openRound(d) : null;
  if (round) {
    const want = parseDone(d).filter((c) => !ids.length || ids.includes(c.id.toUpperCase()));
    const h = heavy(d, want);
    if (h.length) {
      console.error(`verify.mjs: a verification round is open since ${String(round.started).slice(11, 16)} and the verifier runs the commands — ` +
        `not re-running ${h.map((c) => c.id).join(", ")} (each took ≥ ${HEAVY_S}s last time): two copies at once double the load and the time. ` +
        "Wait for its answer (you are woken when it ends), or run only the light ones by id. --force runs them anyway.");
      return 3;
    }
  }
  const { results, failed } = verify(d, ids, { timeoutS });
  logRun(d, results, failed);
  if (a.json) {
    console.log(JSON.stringify({ dir: d, results, failed }, null, 2));
    return failed ? 1 : 0;
  }
  if (!results.length) console.log("no matching criteria in DONE.md");
  for (const r of results) {
    if (r.kind === "manual") {
      console.log(`${r.id}  manual   ${r.verify ? r.verify.slice(0, 100) : "(no verify method)"}`);
      continue;
    }
    const e = r.record;
    console.log(`${r.id}  ${e.exit === 0 ? "PASS" : "FAIL"}     exit ${e.exit}${e.timed_out ? " (timed out)" : ""} in ${e.duration_s}s — \`${e.cmd}\`` +
      (e.artifacts?.length ? ` · ${e.artifacts.length} evidence file(s) kept` : ""));
    if (e.shell_env) console.log(`      ⚠ the shell overrides .env: ${e.shell_env.join(" ")} — if the result depends on it, put it in the criterion's command (or the project's test command)`);
    if (e.exit !== 0 && e.tail.trim()) console.log(e.tail.trim().split("\n").slice(-15).map((l) => `      ${l}`).join("\n"));
  }
  const ran = results.filter((r) => r.kind === "command").length;
  console.log(`verify: ${ran - failed}/${ran} command(s) passed, ${results.length - ran} manual — recorded in ${path.join(path.basename(d), EVIDENCE_FILE)}`);
  return failed ? 1 : 0;
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
