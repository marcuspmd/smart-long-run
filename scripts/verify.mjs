#!/usr/bin/env node
/**
 * Run the done criteria whose `verify:` is a command, and keep a record of what really happened.
 *
 * Usage:
 *   node verify.mjs [dir] [D1 D4 …] [--timeout <seconds>] [--json]
 *   node verify.mjs [dir] --lint        check every command criterion parses, run nothing (before the gate)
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
 * Exit code: 0 when every command run passed, 1 otherwise.
 * Node.js 18+, built-in modules only.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { get as cfgGet, projectRoot } from "./config_get.mjs";
import { collect as collectArtifacts } from "./evidence.mjs";
import { EVIDENCE_FILE } from "./guard.mjs";
import { fmtLocal, isFile, isMain, isoLocal, parseArgs } from "./lib.mjs";
import { parseDone, verifyLint } from "./state.mjs";
import { findStateDir } from "./statedir.mjs";

const TAIL = 2000;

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
  const lines = cmds.map(({ record: e }) => `- ${e.id} ${e.exit === 0 ? "PASS" : "FAIL"} ${e.duration_s}s — \`${e.cmd}\``);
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
    console.log(lint.length ? `verify --lint: ${lint.length} criterion(s) would not run as written — fix them before the gate` : "verify --lint: every command criterion parses");
    return lint.length ? 1 : 0;
  }
  for (const x of lint) console.log(`⚠ ${x.id}: ${x.why}`);
  let timeoutS = parseInt(a.timeout || cfgGet("verification.command_timeout", projectRoot(d), null) || 900, 10);
  if (!(timeoutS > 0)) timeoutS = 900;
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
    if (e.exit !== 0 && e.tail.trim()) console.log(e.tail.trim().split("\n").slice(-15).map((l) => `      ${l}`).join("\n"));
  }
  const ran = results.filter((r) => r.kind === "command").length;
  console.log(`verify: ${ran - failed}/${ran} command(s) passed, ${results.length - ran} manual — recorded in ${path.join(path.basename(d), EVIDENCE_FILE)}`);
  return failed ? 1 : 0;
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
