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
 * A pass is reused (no run, no new record) when the criterion's latest record passed on the very same files: same
 * criterion hash and command, and the same treeFingerprint (git HEAD + diff + untracked files, the state dir left
 * out). Never for `repeat:` criteria, with --fresh, with `verification.cache: false`, or for the verifier of a
 * regular round — the round that can approve the run always runs the commands (docs/specs/speed-and-cost.md).
 * Exit code: 0 when every command run passed, 1 otherwise.
 * Node.js 18+, built-in modules only.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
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

const OPEN_ROUND_SKEW_MS = 5 * 60 * 1000; // a start further ahead than this is a bad clock or a typo, not an open round

/** The regular verification round in progress ({started}), or null — early rounds run beside execution by design. */
export function openRound(d, now = Date.now()) {
  try {
    const p = JSON.parse(fs.readFileSync(path.join(d, "verification", "pending.json"), "utf8"));
    const t = Date.parse(p.started || "");
    return !p.early && t && now - t < OPEN_ROUND_MAX_MS && t <= now + OPEN_ROUND_SKEW_MS ? p : null;
  } catch {
    return null;
  }
}

/** The command criteria among `crits` whose last recorded run took HEAVY_S or more. */
export function heavy(d, crits) {
  const ev = latestEvidence(d);
  return crits.filter((c) => c.command && (ev.get(c.id)?.duration_s || 0) >= HEAVY_S);
}

const REPEAT = /\b(twice|two times|again|duas vezes|segunda vez|second time|repetid[ao]s?|\d+\s*(?:x|vezes|times))\b/i;
const INSPECT = /^\s*(?:!\s*)?(?:node\s+-e|python3?\s+-c|grep\b|test\b|ls\b|cat\b|jq\b|wc\b|stat\b|\[)/;
const BEHAVIOUR = /\b(reprova|rejeita|recusa|rejects?|refuses?|fails?|falha|roda|runs?|passa|passes|retorna|returns?|responde|responds?|bloqueia|blocks?)\b/i;
const CONTENT_CHECK = /\b(?:content check|checagem de conte[úu]do|verifica[çc][ãa]o de conte[úu]do)\b/i;
const NEGATED_REPEAT = /\b(?:n[ãa]o\s+(?:[ée]|s[ãa]o|ser)\s+|(?:is|are|be)\s+not\s+|never\s+)(?:repetid[ao]s?|repeated)\b/gi;
/** Prose of a criterion without what only names things: backticked spans and path/file-like tokens. */
function prose(text) {
  return text.replace(/`[^`]*`/g, " ").replace(/[^\s"'()]*(?:\/|\.[A-Za-z0-9]{1,5}\b|\b[\w]+-[\w-]+\b)[^\s"'()]*/g, (t) => (/[\/]|\.[A-Za-z0-9]{1,5}$|\.[A-Za-z]/.test(t) || /^[\w]+(?:-[\w]+)+$/.test(t) ? " " : t));
}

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
  const words = prose(text);
  const repeatText = words.replace(NEGATED_REPEAT, " ");
  if (REPEAT.test(repeatText) && !c.repeat && !/\brepeat:/i.test(text)) {
    const head = cmd.split(/\s*(?:&&|;|\|\|)\s*/)[0].trim();
    if (head && cmd.split(head).length - 1 < 2 && !/\bfor\b|\bseq\b|--repeat|--runs|repeat-each/.test(cmd)) {
      out.push(`the criterion says it repeats ("${repeatText.match(REPEAT)[0]}") but the command runs once — repeat it in the command (\`${head} && ${head}\`)`);
    }
  }
  if (INSPECT.test(cmd) && BEHAVIOUR.test(words) && !CONTENT_CHECK.test(text)) {
    out.push(`the command inspects a file (\`${cmd.slice(0, 40)}…\`) while the criterion names a behaviour ("${words.match(BEHAVIOUR)[0]}") — run the behaviour, or say in the criterion that it is a content check`);
  }
  const script = cmd.match(RUNS_SCRIPT)?.[1];
  if (script && !/^\.?\/?(?:\.agents|\.claude|\.codex|\.gemini)\//.test(script)) {
    const isTracked = tracked ? tracked(script) : spawnSync("git", ["ls-files", "--error-unmatch", script], { cwd: root, encoding: "utf8" }).status === 0;
    if (!isTracked) out.push(`decided by ${script}, a checker this run writes (not in git) — the verifier must read it and judge whether it checks what the criterion says`);
  }
  out.push(...shellPitfalls(cmd));
  return out;
}

/** Specials the shell expands inside double quotes: `$#`, `$-`, `$0`-`$9` (`"$@"`, `"$1"` alone are idioms). `$?`, `$$`, `$!` are not flagged: `"exit=$?"`, `"/tmp/x.$$"` are intentional. */
export function shellPitfalls(cmd) {
  const s = String(cmd || "");
  const out = [];
  const stack = ["top"];
  for (let i = 0; i < s.length; i++) {
    const ctx = stack[stack.length - 1];
    const ch = s[i];
    if (ctx === "sq") {
      if (ch === "'") stack.pop();
      continue;
    }
    if (ch === "\\") { i++; continue; }
    if (ch === "$" && s[i + 1] === "(") { stack.push("cmd"); i++; continue; }
    if (ctx === "dq") {
      if (ch === '"') stack.pop();
      else if (ch === "$" && s[i + 1] === "{") { const e = s.indexOf("}", i); i = e < 0 ? s.length : e; }
      else if (ch === "$" && /[#0-9@*-]/.test(s[i + 1] || "")) {
        const prev = s[i - 1] || '"';
        const next = s[i + 2] || '"';
        if (!/[\s"]/.test(prev) || !/[\s"]/.test(next)) {
          const sp = s.slice(i, i + 2);
          out.push(`the shell expands ${sp} inside double quotes (…${s.slice(Math.max(0, i - 12), i + 12)}…) — escape it (\\${sp}) or use single quotes`);
        }
        i++;
      }
      continue;
    }
    if (ch === "'") stack.push("sq");
    else if (ch === '"') stack.push("dq");
    else if (ch === ")" && ctx === "cmd") stack.pop();
  }
  return out;
}

/** `sh -n` on the command (nothing runs; verify runs it with /bin/sh): "shell syntax: <first stderr line>", or null. */
export function shellSyntax(cmd) {
  const r = spawnSync("sh", ["-n", "-c", String(cmd || "")], { encoding: "utf8" });
  if (r.error || r.status === 0) return null;
  const line = String(r.stderr || "").split("\n").find((l) => l.trim()) || `exit ${r.status}`;
  return `shell syntax: ${line.replace(/^(?:\/bin\/)?(?:ba)?sh: (?:-c: )?(?:line \d+: )?/, "").trim()}`;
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

/** True when `v` is one shell word: 'single' or "double" quoted (may hold $(…)), or bare chars / $(…) with no operators or spaces. */
export function singleShellWord(v) {
  const s = String(v);
  const skipSub = (i) => { // i at "(" of "$(": index after the matching ")", or -1
    let depth = 0;
    for (; i < s.length; i++) {
      const ch = s[i];
      if (ch === "\\") i++;
      else if (ch === "'") { i = s.indexOf("'", i + 1); if (i < 0) return -1; }
      else if (ch === '"') { i = skipDq(i); if (i < 0) return -1; i--; }
      else if (ch === "(") depth++;
      else if (ch === ")" && --depth === 0) return i + 1;
    }
    return -1;
  };
  const skipDq = (i) => { // i at the opening quote: index after the closing one, or -1
    for (i++; i < s.length; i++) {
      if (s[i] === "\\") i++;
      else if (s[i] === '"') return i + 1;
      else if (s[i] === "$" && s[i + 1] === "(") { i = skipSub(i + 1) - 1; if (i < 0) return -1; }
    }
    return -1;
  };
  for (let i = 0; i < s.length;) {
    const ch = s[i];
    if (ch === "'") { const e = s.indexOf("'", i + 1); if (e < 0) return false; i = e + 1; }
    else if (ch === '"') { i = skipDq(i); if (i < 0) return false; }
    else if (ch === "$" && s[i + 1] === "(") { i = skipSub(i + 1); if (i < 0) return false; }
    else if (ch === "\\") { if (i + 1 >= s.length || /\s/.test(s[i + 1])) return false; i += 2; }
    else if (/[\s;&|()<>`]/.test(ch)) return false;
    else i++;
  }
  return true;
}

/** Every `NAME=value` line of the "## Environment" (or "## Ambiente") section: [{name, value, line, ok}]. */
function specEnvLines(d) {
  const f = path.join(d, "SPEC.md");
  if (!isFile(f)) return [];
  const text = fs.readFileSync(f, "utf8").replace(/<!--[\s\S]*?-->/g, "");
  const m = text.match(/^##[ \t]+(?:Environment|Ambiente)[ \t]*$([\s\S]*?)(?=^##?[ \t]|(?![\s\S]))/im);
  if (!m) return [];
  const out = [];
  for (let line of m[1].split(/\r?\n/)) {
    line = line.trim().replace(/^[-*][ \t]+/, "");
    const bt = line.match(/^`(.*)`$/);
    if (bt) line = bt[1].trim();
    const kv = line.match(/^([A-Za-z_]\w*)=(.*)$/);
    if (kv) out.push({ name: kv[1], value: kv[2], line, ok: singleShellWord(kv[2]) });
  }
  return out;
}

/**
 * `NAME=value` lines of the "## Environment" (or "## Ambiente") section of SPEC.md: the environment every verify
 * command runs in. The value must be a single shell word (quoted, or with `$(...)`); returns [[name, value]].
 * Other lines (prose after the value) are not executed: see specEnvProblems.
 */
export function specEnv(d) {
  return specEnvLines(d).filter((l) => l.ok).map((l) => [l.name, l.value]);
}

/** The Environment lines that are not a single shell word (not executed): [line]. */
export function specEnvProblems(d) {
  return specEnvLines(d).filter((l) => !l.ok).map((l) => l.line);
}

/** Why a run that exited 0 executed no test at all (zero tests, or all skipped), or null. Anchored to summary lines. */
export function emptyRun(output) {
  const all = String(output || "").replace(/\x1b\[[0-9;]*m/g, "").split("\n");
  // test NAMES (TAP "# Subtest:", "ok N -", "not ok N -") can say anything, e.g. "pytest: no tests ran"
  const lines = all.filter((l) => !/^\s*(?:# Subtest:|(?:not )?ok \d+ -)/.test(l));
  const o = lines.join("\n");
  // any real pass count means tests ran (a monorepo where one package is empty, a mixed run)
  if (/\b[1-9]\d* passed\b/.test(o) || /^(?:# |ℹ )pass [1-9]/m.test(o) || /\b[1-9]\d* passing\b/.test(o)) return null;
  if (/^=+ no tests ran\b/m.test(o)) return "pytest: no tests ran";
  if (/^collected 0 items\b/m.test(o)) return "pytest: collected 0 items";
  const summary = lines.filter((l) => /^[=\s]*(?:\d+ [a-z]+(?:, )?)+ in [\d.]+s[=\s]*$/i.test(l) && /\b\d+ (skipped|deselected)\b/.test(l)).pop();
  if (summary && !/\b\d+ (passed|failed|errors?|xpassed|xfailed)\b/.test(summary)) return `only skipped/deselected tests (${summary.replace(/[=\s]+/g, " ").trim()})`;
  if (/^\s*Tests\s+(\d+ skipped|\d+ todo)( \| \d+ (skipped|todo))*\s*\(\d+\)\s*$/m.test(o)) return "vitest: all tests skipped";
  if (/^Tests:\s+(\d+ skipped(, )?|\d+ todo(, )?)+,?\s*\d+ total/m.test(o)) return "jest: all tests skipped";
  if (/^No test files found/m.test(o)) return "vitest: No test files found";
  if (/^No tests found, exiting with code/m.test(o)) return "jest: No tests found";
  if (/^\s*0 passing\b/m.test(o)) return "mocha: 0 passing";
  const t0m = o.match(/^(# |ℹ )tests 0\s*$/m);
  if (t0m) return `node --test: ${t0m[1]}tests 0`;
  const sk = o.match(/^(?:# |ℹ )skipped (\d+)\s*$/m);
  if (/^(?:# |ℹ )pass 0\s*$/m.test(o) && sk && Number(sk[1]) > 0) return `node --test: # pass 0, all ${sk[1]} skipped`;
  return null;
}

/** True when the Environment prefix itself fails (syntax error, or running it alone exits non-zero with an outer-shell error). Skipped invalid lines never count. */
export function envPrefixBroken(prefix, { cwd = process.cwd(), env = process.env } = {}) {
  if (!prefix) return false;
  if (shellSyntax(prefix)) return true;
  const r = spawnSync("sh", ["-c", `${prefix}true`], { encoding: "utf8", cwd, env });
  // status is not checked: `K=$(missing); export K; true` exits 0 while still printing the shell's error
  return !r.error && String(r.stderr || "").split("\n").some((l) => /^(?:\/bin\/)?(?:ba|da)?sh: /.test(l));
}

/** Shell text that sets and exports the Environment pairs. */
export function envPrefix(env) {
  return env.map(([k, v]) => `${k}=${v}; export ${k}; `).join("");
}

const MAX_UNTRACKED = 5000;
const HASH_LIMIT = 2 * 1024 * 1024;

/**
 * The state of the project's files, as one hash: git HEAD, the diff against it (staged and not) and every
 * untracked, not-ignored file (path, size, content hash up to 2 MB, else mtime). The state dir is left out: the
 * run's own records are not an input of the code under test. null outside git or past MAX_UNTRACKED files.
 */
export function treeFingerprint(root, stateDir = null) {
  const g = (...args) => spawnSync("git", args, { cwd: root, encoding: "buffer", maxBuffer: 256 * 1024 * 1024 });
  const head = g("rev-parse", "--verify", "-q", "HEAD");
  if (head.error || (head.status !== 0 && head.status !== 1)) return null;
  const top = g("rev-parse", "--show-toplevel");
  if (top.status !== 0) return null;
  const real = (x) => { try { return fs.realpathSync(x); } catch { return path.resolve(x); } }; // /var vs /private/var
  const rel = stateDir ? path.relative(real(root), real(stateDir)).split(path.sep).join("/") : "";
  const ex = rel && !rel.startsWith("..") ? [`:(exclude)${rel}`] : [];
  const h = createHash("sha256");
  h.update(head.stdout || "");
  const diff = g("diff", "HEAD", "--binary", "--no-ext-diff", "--", ".", ...ex);
  if (diff.status !== 0 && head.status === 0) return null;
  h.update(diff.stdout || "");
  const un = g("ls-files", "--others", "--exclude-standard", "-z", "--", ".", ...ex);
  if (un.status !== 0) return null;
  const files = String(un.stdout || "").split("\0").filter(Boolean).sort();
  if (files.length > MAX_UNTRACKED) return null;
  for (const f of files) {
    try {
      const st = fs.statSync(path.join(root, f));
      h.update(`${f}\0${st.size}\0`);
      h.update(st.size <= HASH_LIMIT ? fs.readFileSync(path.join(root, f)) : String(st.mtimeMs));
    } catch {
      h.update(`${f}\0gone`);
    }
  }
  return h.digest("hex").slice(0, 20);
}

/** Why a criterion must run even with a cache, or null when its latest record may stand in for a run. */
function cachedPass(c, last, tree) {
  if (!tree || !last || (c.repeat || 1) > 1) return null;
  if (last.exit !== 0 || last.empty_run || last.tree !== tree || last.hash !== c.hash || last.cmd !== c.command) return null;
  return last;
}

/** Run one criterion's command and append the record. Returns the record. */
export function runCriterion(d, c, { timeoutS = 900, by = "", tree = null } = {}) {
  const root = projectRoot(d);
  const t0 = Date.now();
  const env = specEnv(d);
  const prefix = envPrefix(env);
  const cmdEnv = { ...process.env, LONGRUN_RUN: d }; // the same cwd + env go to the prefix check below
  const total = Math.max(1, c.repeat || 1);
  let r, output, errText = "", timedOut, exit, passed = 0, empty = null, done = 0, eachMax = 0;
  for (let i = 0; i < total; i++) {
    const left = timeoutS * 1000 - (Date.now() - t0); // the timeout is a total budget for all N runs
    if (i && left <= 0) break; // out of time: the remaining runs count as failed
    const r0 = Date.now();
    r = spawnSync(prefix + c.command, { shell: true, cwd: root, encoding: "utf8", timeout: Math.max(1, left),
      maxBuffer: 64 * 1024 * 1024, env: cmdEnv });
    done++;
    eachMax = Math.max(eachMax, Date.now() - r0);
    const to = r.error?.code === "ETIMEDOUT" || (r.status === null && r.signal);
    const out = `${r.stdout || ""}${r.stderr || ""}` + (r.error && !to ? `\n${r.error.message}` : "");
    let ex = to ? 124 : r.status ?? 1;
    let em = null;
    if (ex === 0 && (em = emptyRun(out))) ex = 1;
    if (ex === 0) passed++;
    if (i === 0 || ex !== 0 || exit === 0) { // keep the last failing run, else the last run
      if (exit === undefined || exit === 0 || ex !== 0) { exit = ex; output = out; errText = String(r.stderr || ""); timedOut = to; empty = em; }
    }
  }
  const cut = done < total; // budget ran out before all N runs: the rest are failed
  if (cut) { exit = 124; timedOut = true; }
  const rec = {
    id: c.id, hash: c.hash, cmd: c.command,
    exit,
    timed_out: !!timedOut || undefined,
    duration_s: Math.round((Date.now() - t0) / 100) / 10,
    at: isoLocal(),
    tail: output.slice(-TAIL),
  };
  if (tree) rec.tree = tree; // the files it ran on: an identical later call may reuse this pass
  if (total > 1) rec.duration_each_s = Math.round(eachMax / 100) / 10; // the slowest single run; duration_s is the total wall time
  if (by) rec.by = by; // "verifier": counted in the round's LOG entry by `verification.mjs record`, not logged per run
  if (empty) Object.assign(rec, { exit_raw: 0, empty_run: empty });
  if (total > 1) {
    Object.assign(rec, { runs: total, passed });
    const line = `${passed}/${total} runs passed${done < total ? ` — timeout after ${done}/${total} runs (budget ${timeoutS}s for all)` : ""}`;
    rec.tail = (rec.tail + (rec.tail.endsWith("\n") ? "" : "\n") + line + "\n").slice(-TAIL);
  }
  // exit 127 / exit 2 + "syntax error" also come from the code under test: blame DONE.md only when the OUTER shell said it
  const outer = errText.split("\n").some((l) => /^(?:\/bin\/)?(?:ba|da)?sh: /.test(l));
  const syntax = rec.exit === 2 && /syntax error|unexpected (EOF|token)/i.test(errText);
  if (rec.exit === 127 || syntax) {
    if (outer) {
      rec.broken = rec.exit === 127 ? "exit 127: command not found" : "shell syntax error";
      if (envPrefixBroken(prefix, { cwd: root, env: cmdEnv })) rec.broken_in = "SPEC.md Environment";
    } else rec.not_runnable = rec.exit === 127 ? "exit 127" : "exit 2, syntax error";
  }
  if (env.length) rec.env = env.map(([k]) => k);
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
  const lines = cmds.map(({ record: e }) => `- ${e.id} ${e.exit === 0 ? "PASS" : "FAIL"} ${e.duration_s}s — \`${e.cmd}\`${e.runs ? ` · ${e.passed}/${e.runs} runs passed` : ""}${e.broken ? ` · broken command (${e.broken})${e.broken_in ? ` — fix ${e.broken_in}` : ""}` : ""}${e.not_runnable ? ` · command or script not runnable (${e.not_runnable})` : ""}${e.empty_run ? ` · no test ran: ${e.empty_run}` : ""}${e.shell_env ? ` · shell overrides .env: ${e.shell_env.join(" ")}` : ""}`);
  const manual = results.filter((r) => r.kind === "manual").map((r) => r.id);
  if (manual.length) lines.push(`- manual (not run): ${manual.join(", ")}`);
  const title = `verify.mjs: ${cmds.length - failed}/${cmds.length} passed` + (bad.length ? ` — failed: ${bad.join(", ")}` : "");
  try {
    fs.appendFileSync(f, `\n## ${fmtLocal()} — ${title}\n${lines.join("\n")}\n`, "utf8");
  } catch {
    /* the log is a convenience: never fail the verification over it */
  }
}

/** Whether this call may reuse passes: not --fresh, not `verification.cache: false`, not a regular round's verifier. */
export function cacheAllowed(d, { fresh = false, by = "" } = {}) {
  if (fresh) return false;
  if (String(cfgGet("verification.cache", projectRoot(d), "true")) === "false") return false;
  if (by === "verifier" && openRound(d)) return false;
  return true;
}

/** { results: [{id, kind: 'command' | 'manual', record?, cached?}], failed } */
export function verify(d, ids = [], opts = {}) {
  const want = new Set(ids.map((x) => x.toUpperCase()));
  const crits = parseDone(d).filter((c) => !want.size || want.has(c.id.toUpperCase()));
  const results = [];
  let failed = 0;
  // the files as they are before anything runs: a command that writes files must not change its own key
  const tree = crits.some((c) => c.command) ? treeFingerprint(projectRoot(d), d) : null;
  const reuse = tree && cacheAllowed(d, opts);
  const latest = reuse ? latestEvidence(d) : null;
  for (const c of crits) {
    if (!c.command) {
      results.push({ id: c.id, kind: "manual", verify: c.verify });
      continue;
    }
    const hit = reuse ? cachedPass(c, latest.get(c.id), tree) : null;
    if (hit) {
      results.push({ id: c.id, kind: "command", record: hit, cached: true });
      continue;
    }
    const record = runCriterion(d, c, { ...opts, tree });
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
      "--fresh": { name: "fresh", type: "bool" },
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
    const envList = specEnv(d);
    const prefix = envPrefix(envList);
    const envBad = specEnvProblems(d);
    const envSyntax = envList.length ? shellSyntax(prefix) : null;
    const envWeak = shellPitfalls(prefix);
    for (const c of parseDone(d).filter((c) => c.command && (!ids.length || ids.includes(c.id.toUpperCase())))) {
      const why = envSyntax ? null : shellSyntax(prefix + c.command);
      if (why && !lint.some((x) => x.id === c.id)) lint.push({ id: c.id, why });
    }
    for (const x of lint) console.log(`${x.id}  BROKEN   ${x.why}`);
    for (const l of envBad) console.log(`ENV  BROKEN  SPEC.md Environment line "${l}": not a single shell word — quote the value`);
    if (envSyntax) console.log(`ENV  BROKEN  SPEC.md Environment: ${envSyntax}`);
    for (const w of envWeak) console.log(`ENV  WEAK     SPEC.md Environment: ${w}`);
    const envBroken = envBad.length + (envSyntax ? 1 : 0);
    for (const x of weakCriteria(d).filter((w) => !ids.length || ids.includes(w.id.toUpperCase()))) console.log(`${x.id}  WEAK     ${x.why}`);
    const unseen = ids.length ? null : unseenUi(parseDone(d));
    if (unseen) console.log(`UI   WEAK     ${unseen}`);
    console.log(lint.length || envBroken ? `verify --lint: ${lint.length + envBroken} item(s) would not run as written — fix them before the gate` : "verify --lint: every command criterion parses");
    return lint.length || envBroken ? 1 : 0;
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
  const { results, failed } = verify(d, ids, { timeoutS, fresh: !!a.fresh, ...(a.verifier ? { by: "verifier" } : {}) });
  // ids that all pass leave only the evidence record; a failure or a run of every criterion reaches the LOG
  // the verifier's runs are summarized once, in its round's entry (cost-tracker round 8: 22 "verify.mjs: 1/1 passed" entries)
  if (failed || (!a.verifier && !ids.length)) logRun(d, results, failed); // failures reach the LOG even if the verifier dies before `record`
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
    if (r.cached) {
      console.log(`${r.id}  PASS     cached — passed at ${String(e.at).slice(11, 16)} on these same files (${e.duration_s}s then) — --fresh runs it`);
      continue;
    }
    console.log(`${r.id}  ${e.exit === 0 ? "PASS" : "FAIL"}     exit ${e.exit}${e.timed_out ? " (timed out)" : ""} in ${e.duration_s}s — \`${e.cmd}\`` +
      (e.artifacts?.length ? ` · ${e.artifacts.length} evidence file(s) kept` : ""));
    if (e.runs) console.log(`      ${e.passed}/${e.runs} runs passed${e.passed === e.runs ? "" : " — the criterion must pass every time"}`);
    if (e.broken) console.log(`      broken command (${e.broken}) — fix ${e.broken_in || "the command in DONE.md"}, the code is not what failed`);
    if (e.not_runnable) console.log(`      command or script not runnable (${e.not_runnable}) — the command, a script it runs or a missing binary; check the output below`);
    if (e.empty_run) console.log(`      no test ran: ${e.empty_run} (the command exited 0, but that is not a pass)`);
    if (e.shell_env) console.log(`      ⚠ the shell overrides .env: ${e.shell_env.join(" ")} — if the result depends on it, put it in the criterion's command (or the project's test command)`);
    if (e.exit !== 0 && e.tail.trim()) console.log(e.tail.trim().split("\n").slice(-15).map((l) => `      ${l}`).join("\n"));
  }
  const ran = results.filter((r) => r.kind === "command").length;
  const hits = results.filter((r) => r.cached).length;
  console.log(`verify: ${ran - failed}/${ran} command(s) passed${hits ? ` (${hits} cached)` : ""}, ${results.length - ran} manual — recorded in ${path.join(path.basename(d), EVIDENCE_FILE)}`);
  return failed ? 1 : 0;
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
