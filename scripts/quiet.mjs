#!/usr/bin/env node
/**
 * Run a command with long output (a test suite, a benchmark, a build, a SQL dump) keeping the full output in a
 * file and only what decides the next move in the context: exit code, duration, the lines that say what failed
 * or how it ended, and the tail.
 *
 * Why: everything a command prints stays in the agent's context and is re-read by every later request. In
 * billing-e2e-realistic the test/benchmark output was ~27k tokens of the main session's context — re-read by
 * ~100 requests after it. The detail is still one `sed -n`/`grep` away, in the file, when something fails.
 *
 * Usage:  node quiet.mjs [state_dir] [--tail 15] [--name label] -- <command …>
 *   the command runs in a shell (pipes, &&, env vars work); its exit code is quiet.mjs's exit code.
 *   output file: <state_dir>/tmp/out/<time>-<label>.log (state_dir: given, or the run found from here, else the OS temp dir)
 * Node.js 18+, built-in modules only.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isMain } from "./lib.mjs";
import { findStateDir } from "./statedir.mjs";

// what decides the next move before the tail: what failed (the runners' summary lines are in the tail)
export const SIGNAL_RE = /\b(errors?|fail(s|ed|ure|ures|ing)?|exception|traceback|assert(ion)?(error)?|panic(ked)?|fatal|timed? ?out|not ok)\b|✖|✗|✘|❌|ERR!/i;
// "0 failed", "fail 0", "errors: 0", "failures=0": a count of nothing is not a failure
const ZERO_RE = /\b0\s+(fail\w*|errors?)\b|\b(fail\w*|errors?)\s*[:=]?\s*0\b(?![.,]\d)/i;
const isSignal = (l) => SIGNAL_RE.test(l) && !ZERO_RE.test(l);
const MAX_LINE = 300;

const clip = (l) => (l.length > MAX_LINE ? `${l.slice(0, MAX_LINE)} … (+${l.length - MAX_LINE} chars)` : l);

/** The lines to show: up to `signals` signal lines before the tail, then the last `tail` lines. */
export function digest(text, { tail = 15, signals = 20 } = {}) {
  const lines = text.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").split(/\r?\n/);
  while (lines.length && !lines.at(-1).trim()) lines.pop();
  const start = Math.max(0, lines.length - tail);
  const hits = [];
  for (let i = 0; i < start && hits.length < signals; i++) if (isSignal(lines[i])) hits.push(i);
  const extra = lines.slice(0, start).filter(isSignal).length - hits.length;
  const out = [];
  let prev = -1;
  for (const i of hits) {
    if (i !== prev + 1) out.push("  …");
    out.push(clip(lines[i]));
    prev = i;
  }
  if (extra > 0) out.push(`  … ${extra} more matching line(s) in the file`);
  if (start > 0 && prev !== start - 1) out.push("  …");
  for (const l of lines.slice(start)) out.push(clip(l));
  return { lines: lines.length, shown: out };
}

function outDir(stateDir) {
  const base = stateDir ? path.join(stateDir, "tmp", "out") : path.join(os.tmpdir(), "smart-long-run-out");
  fs.mkdirSync(base, { recursive: true });
  return base;
}

const stamp = () => new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
const label = (cmd) => cmd.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "cmd";

export function run(cmd, { stateDir = null, name = null, tail = 15 } = {}) {
  const file = path.join(outDir(stateDir), `${stamp()}-${name ? label(name) : label(cmd)}.log`);
  const fd = fs.openSync(file, "w");
  const t0 = Date.now();
  return new Promise((resolve) => {
    const child = spawn(process.env.SHELL && !/fish/.test(process.env.SHELL) ? process.env.SHELL : "bash", ["-c", cmd],
      { stdio: ["ignore", fd, fd], env: process.env });
    const done = (code) => {
      fs.closeSync(fd);
      const text = fs.readFileSync(file, "utf8");
      const d = digest(text, { tail });
      resolve({ code, file, seconds: (Date.now() - t0) / 1000, ...d });
    };
    child.on("error", () => done(127));
    child.on("close", (code, signal) => done(code ?? (signal ? 128 : 1)));
  });
}

async function main(argv) {
  const sep = argv.indexOf("--");
  if (sep < 0 || sep === argv.length - 1) {
    console.error("usage: node quiet.mjs [state_dir] [--tail 15] [--name label] -- <command …>");
    return 2;
  }
  const own = argv.slice(0, sep);
  const cmd = argv.slice(sep + 1).join(" ");
  const opt = (k) => {
    const i = own.indexOf(k);
    if (i < 0) return null;
    const v = own[i + 1];
    own.splice(i, 2);
    return v;
  };
  const tail = Math.max(1, parseInt(opt("--tail") || "15", 10) || 15);
  const name = opt("--name");
  const stateDir = findStateDir(own[0] || process.cwd()) || null;
  const r = await run(cmd, { stateDir, name, tail });
  const rel = path.relative(process.cwd(), r.file);
  console.log(`[quiet] exit ${r.code} · ${r.seconds.toFixed(1)}s · ${r.lines} line(s) → ${rel.startsWith("..") ? r.file : rel}`);
  for (const l of r.shown) console.log(l);
  if (r.code !== 0) console.log(`[quiet] failed: read around the failure in the file (grep -n / sed -n), not the whole output`);
  return r.code;
}

if (isMain(import.meta.url)) main(process.argv.slice(2)).then((c) => { process.exitCode = c; });
