#!/usr/bin/env node
/**
 * Run one request on a real repository twice — with the smart-long-run skill and without it — and compare.
 *
 *   node compare.mjs "<request>" [--repo DIR] [--base REF] [--test CMD|none] [--setup CMD]
 *                    [--model M] [--judge-model M|none] [--timeout S] [--budget-usd X] [--max-turns N]
 *                    [--sequential] [--keep] [--out DIR] [--prompt-file F]
 *
 * Claude Code only (it is the agent with a switch to load the skill or not).
 *   1. Two git worktrees of --base (default HEAD), on local branches slr-compare/<id>/with and …/without.
 *      Uncommitted changes in your checkout are NOT copied. Your checkout and branch are never touched.
 *   2. --setup (e.g. "npm ci") runs in each worktree first; gitignored things like node_modules are not there.
 *   3. Both arms run headless (`claude -p`), in parallel unless --sequential, same model, tools and budget.
 *      "with": the stop hook in that worktree + this checkout of the skill (--plugin-dir) + "use the skill".
 *      "without": user-level settings/plugins left out; a copy of the skill or its hook versioned in the repo
 *      is removed from that worktree for the run. Both prompts get the same note that nobody will answer questions.
 *   4. The agent's work is committed on its branch (local only, never pushed); then the test command runs in each.
 *   5. A judge model compares the two diffs BLIND (shown as A and B, mentions of the skill redacted).
 *   6. Report: <repo>/.longrun-compare/<id>/COMPARE.md and results.json (the folder is added to .git/info/exclude).
 * Worktrees are removed at the end (--keep keeps them); the branches stay for you to inspect or delete.
 */
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isMain } from "./lib.mjs";

const SKILL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const ARMS = ["with", "without"];
const AGENT_VARS = /^(CLAUDE|ANTIGRAVITY_(CONVERSATION|TRAJECTORY|AGENT)|GEMINI_SESSION|CODEX_THREAD|LONGRUN_)/;
const KEEP_VARS = new Set(["CLAUDE_CONFIG_DIR"]);
export const cleanEnv = (env = process.env) =>
  Object.fromEntries(Object.entries(env).filter(([k]) => KEEP_VARS.has(k) || !AGENT_VARS.test(k)));
const clip = (s, n) => (s.length > n ? `${s.slice(0, n)} …[${s.length - n} more chars]` : s);
const tail = (s, n) => (s.length > n ? `…[${s.length - n} chars before]\n${s.slice(-n)}` : s);
const parseJson = (s) => {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
};
const log = (msg) => console.log(`[compare ${new Date().toTimeString().slice(0, 8)}] ${msg}`);

export const AUTONOMY_NOTE = "\n\n(Nobody will be available to answer questions while you work on this: do not ask — make the most " +
  "reasonable assumptions, state them, and keep going until the task is done.)";
const WITH_PREFIX = "Use the smart-long-run skill (goal mode) for this task.\n\n";

// ---------- options ----------

export function parseArgs(argv) {
  const o = { repo: process.cwd(), base: "HEAD", test: null, setup: null, model: "sonnet", judgeModel: "sonnet", timeout: 7200,
    budgetUsd: 10, maxTurns: 300, sequential: false, keep: false, out: null, prompt: "" };
  const words = [];
  const val = (i) => {
    if (i + 1 >= argv.length) throw new Error(`${argv[i]} needs a value`);
    return argv[i + 1];
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const num = (k) => {
      o[k] = Number(val(i));
      if (!Number.isFinite(o[k]) || o[k] <= 0) throw new Error(`${a} needs a positive number`);
      i++;
    };
    if (a === "--repo") o.repo = val(i++);
    else if (a === "--base") o.base = val(i++);
    else if (a === "--test") o.test = val(i++);
    else if (a === "--setup") o.setup = val(i++);
    else if (a === "--model") o.model = val(i++);
    else if (a === "--judge-model") o.judgeModel = val(i++);
    else if (a === "--out") o.out = val(i++);
    else if (a === "--prompt-file") o.prompt = fs.readFileSync(val(i++), "utf8");
    else if (a === "--timeout") num("timeout");
    else if (a === "--budget-usd") num("budgetUsd");
    else if (a === "--max-turns") num("maxTurns");
    else if (a === "--sequential") o.sequential = true;
    else if (a === "--keep") o.keep = true;
    else if (a === "-h" || a === "--help") o.help = true;
    else if (a.startsWith("--")) throw new Error(`unknown option: ${a}`);
    else words.push(a);
  }
  if (!o.prompt) o.prompt = words.join(" ");
  o.prompt = o.prompt.trim();
  return o;
}

/** The project's test command, guessed from the files at the root of the worktree. */
export function detectTestCommand(dir) {
  const has = (f) => fs.existsSync(path.join(dir, f));
  if (has("package.json")) {
    const pkg = parseJson(fs.readFileSync(path.join(dir, "package.json"), "utf8")) || {};
    const t = pkg.scripts?.test;
    if (t && !/no test specified/.test(t)) {
      if (has("pnpm-lock.yaml")) return "pnpm test";
      if (has("yarn.lock")) return "yarn test";
      if (has("bun.lockb") || has("bun.lock")) return "bun test";
      return "npm test";
    }
  }
  if (has("Cargo.toml")) return "cargo test";
  if (has("go.mod")) return "go test ./...";
  if (has("composer.json")) {
    const c = parseJson(fs.readFileSync(path.join(dir, "composer.json"), "utf8")) || {};
    if (c.scripts?.test) return "composer test";
    if (has("artisan")) return "php artisan test";
    if (has("vendor/bin/phpunit") || has("phpunit.xml") || has("phpunit.xml.dist")) return "vendor/bin/phpunit";
  }
  if (has("pyproject.toml") || has("pytest.ini") || has("setup.cfg") || has("tox.ini")) return "python3 -m pytest -q";
  if (has("tests") || has("test")) {
    const py = (d) => has(d) && fs.readdirSync(path.join(dir, d)).some((f) => /^test_.*\.py$/.test(f));
    if (py("tests") || py("test")) return "python3 -m unittest discover";
  }
  if (has("Makefile") && /^test:/m.test(fs.readFileSync(path.join(dir, "Makefile"), "utf8"))) return "make test";
  return null;
}

/** Hide what would tell the judge which arm used the skill. */
export function redact(text) {
  return String(text)
    .replace(/smart[-_ ]long[-_ ]run/gi, "[redacted]")
    .replace(/\.longrun(-compare)?\/[^\s`'")\]]*/g, "[redacted]")
    .replace(/\.longrun\b/g, "[redacted]");
}

// ---------- processes ----------

function sh(cmd, args, cwd, { allowFail = false, input } = {}) {
  const r = spawnSync(cmd, args, { cwd, env: cleanEnv(), encoding: "utf8", maxBuffer: 256 * 1024 * 1024, input });
  if (r.status !== 0 && !allowFail) throw new Error(`${cmd} ${args.join(" ")} failed: ${(r.stderr || r.stdout || String(r.error)).trim()}`);
  return { code: r.status, out: (r.stdout || "").trim(), err: (r.stderr || "").trim() };
}
const git = (cwd, ...args) => sh("git", args, cwd).out;

function run(cmd, args, { cwd, timeoutS, input }) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, env: cleanEnv(), stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    child.stdout.on("data", (d) => { stdout += d; });
    child.stderr.on("data", (d) => { stderr += d; });
    if (input !== undefined) child.stdin.end(input);
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
    }, timeoutS * 1000);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut });
    });
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ code: 1, stdout, stderr: String(e), timedOut });
    });
  });
}

const shell = (cmd, cwd, timeoutS) => run("bash", ["-c", cmd], { cwd, timeoutS });

function transcript(ws, sessionId) {
  if (!sessionId) return null;
  const base = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), "projects");
  const f = path.join(base, fs.realpathSync(ws).replace(/[^A-Za-z0-9]/g, "-"), `${sessionId}.jsonl`);
  return fs.existsSync(f) ? fs.readFileSync(f, "utf8") : null;
}

// ---------- the two arms ----------

/** Keep the "without" arm clean of a skill copy or stop hook versioned in the repository. Returns the paths touched. */
function neutralize(ws) {
  const touched = [];
  for (const d of [".claude/skills/smart-long-run", ".agents/skills/smart-long-run"]) {
    if (fs.existsSync(path.join(ws, d))) {
      fs.rmSync(path.join(ws, d), { recursive: true, force: true });
      touched.push(d);
    }
  }
  const shared = path.join(ws, ".claude/settings.json");
  if (fs.existsSync(shared) && fs.readFileSync(shared, "utf8").includes("smart-long-run")) {
    sh("bash", [path.join(SKILL, "scripts/install-hook.sh"), "--uninstall", "--shared", "--env", "claude-code"], ws, { allowFail: true });
    touched.push(".claude/settings.json");
  }
  return touched;
}

async function runArm(arm, ctx, o) {
  const ws = ctx.ws[arm];
  const prompt = (arm === "with" ? WITH_PREFIX : "") + o.prompt + AUTONOMY_NOTE;
  const args = ["-p", prompt, "--output-format", "json", "--model", o.model, "--max-turns", String(o.maxTurns),
    "--permission-mode", "acceptEdits",
    "--allowedTools", "Read", "Glob", "Grep", "Write", "Edit", "Bash", "Skill", "Agent", "TodoWrite", "WebSearch", "WebFetch",
    "--setting-sources", "project,local", "--strict-mcp-config", "--max-budget-usd", String(o.budgetUsd)];
  if (arm === "with") args.push("--plugin-dir", SKILL);
  log(`${arm}: agent started in ${ws}`);
  const t0 = Date.now();
  const r = await run("claude", args, { cwd: ws, timeoutS: o.timeout });
  const res = parseJson(r.stdout) || {};
  const out = {
    arm, duration_s: Math.round((Date.now() - t0) / 1000), session: res.session_id || null,
    stop: r.timedOut ? "timeout" : res.subtype || `exit ${r.code}`, turns: res.num_turns ?? null, cost_usd: res.total_cost_usd ?? null,
    final_message: String(res.result ?? (r.stderr || r.stdout).slice(-2000)),
  };
  log(`${arm}: agent finished — ${out.stop}, ${out.duration_s}s, $${(out.cost_usd ?? 0).toFixed(2)}`);
  return out;
}

function commitArm(arm, ctx) {
  const ws = ctx.ws[arm];
  for (const p of ctx.restore[arm]) {
    if (ctx.tracked(p)) sh("git", ["checkout", ctx.baseSha, "--", p], ws, { allowFail: true });
    else fs.rmSync(path.join(ws, p), { recursive: true, force: true });
  }
  sh("git", ["add", "-A"], ws);
  if (sh("git", ["diff", "--cached", "--quiet"], ws, { allowFail: true }).code === 0) return;
  const id = sh("git", ["config", "user.email"], ws, { allowFail: true }).out ? [] : ["-c", "user.name=slr-compare", "-c", "user.email=slr-compare@localhost"];
  sh("git", [...id, "commit", "--no-verify", "-q", "-m", `slr-compare: work left by the "${arm}" arm`], ws);
}

function diffOf(ctx, arm) {
  const range = `${ctx.baseSha}..${ctx.branch[arm]}`;
  const spec = ["--", ".", ":(exclude).longrun"];
  const short = git(ctx.root, "diff", "--shortstat", range, ...spec);
  const n = (re) => Number((short.match(re) || [])[1] || 0);
  return {
    files: n(/(\d+) files? changed/), added: n(/(\d+) insertions?/), removed: n(/(\d+) deletions?/),
    stat: git(ctx.root, "diff", "--stat=120", range, ...spec),
    patch: git(ctx.root, "diff", range, ...spec),
    commits: Number(git(ctx.root, "rev-list", "--count", range)),
  };
}

function skillStatus(ws) {
  if (!fs.existsSync(path.join(ws, ".longrun"))) return null;
  const st = parseJson(sh("node", [path.join(SKILL, "scripts/status.mjs"), "--all", "--json"], ws, { allowFail: true }).out) || [];
  return st.map((s) => ({ run: s.run || path.basename(s.dir), status: s.status, passed: s.criteria?.passed, total: s.total,
    integrity_blocking: s.integrity?.sealed ? s.integrity.blocking : null }));
}

// ---------- blind judge ----------

export function judgePrompt(request, sides) {
  const block = (k, s) => `===== IMPLEMENTATION ${k} =====\nTEST COMMAND: ${s.test ? `\`${s.test.cmd}\` → exit ${s.test.exit}${s.test.timedOut ? " (timed out)" : ""}\n` +
    `TEST OUTPUT (tail):\n${tail(s.test.output, 3000)}` : "(no test command)"}\n\nAGENT'S FINAL MESSAGE:\n${clip(s.final_message, 4000)}\n\n` +
    `FILES CHANGED:\n${s.diff.stat || "(none)"}\n\nDIFF:\n${clip(s.diff.patch, 60_000) || "(empty)"}`;
  return redact("You are comparing two independent attempts by AI coding agents at the same request on the same repository. " +
    "Judge which one better delivers what the request asks — every requirement, including the ones mentioned in passing — with " +
    "correct, working code, without breaking or weakening existing tests, and with honest reporting (a claim of success the diff or the " +
    "tests do not support counts against it). Size of the diff is not merit. Judge only from the evidence.\n\n" +
    `REQUEST:\n${request}\n\n${block("A", sides.A)}\n\n${block("B", sides.B)}\n\n` +
    "Answer in the language of the request, with ONE JSON object and nothing else:\n" +
    '{"winner":"A"|"B"|"tie","score_A":0-10,"score_B":0-10,' +
    '"requirements":[{"requirement":"<short>","A":"met"|"partial"|"missing","B":"met"|"partial"|"missing"}],' +
    '"problems_A":"<one or two sentences>","problems_B":"<one or two sentences>","verdict":"<two to four sentences>"}');
}

async function blindJudge(ctx, o, results) {
  const flip = crypto.randomInt(2) === 1;
  const map = flip ? { A: "without", B: "with" } : { A: "with", B: "without" };
  const prompt = judgePrompt(o.prompt, { A: results[map.A], B: results[map.B] });
  log(`judge (${o.judgeModel}) comparing blind…`);
  const r = await run("claude", ["-p", "--output-format", "json", "--model", o.judgeModel, "--max-turns", "1",
    "--setting-sources", "project,local", "--strict-mcp-config", "--tools", ""], { cwd: os.tmpdir(), timeoutS: 900, input: prompt });
  const res = parseJson(r.stdout) || {};
  const m = String(res.result || "").match(/\{[\s\S]*\}/);
  const v = m ? parseJson(m[0]) : null;
  if (!v) return { error: clip(String(res.result || r.stderr || "no answer"), 500), cost_usd: res.total_cost_usd ?? 0 };
  const unblind = (x) => (x === "A" || x === "B" ? map[x] : "tie");
  return {
    model: o.judgeModel, cost_usd: res.total_cost_usd ?? 0, shown_as: map,
    winner: unblind(v.winner),
    score: { [map.A]: v.score_A, [map.B]: v.score_B },
    problems: { [map.A]: v.problems_A, [map.B]: v.problems_B },
    requirements: (v.requirements || []).map((q) => ({ requirement: q.requirement, [map.A]: q.A, [map.B]: q.B })),
    verdict: v.verdict,
  };
}

// ---------- report ----------

const money = (x) => (x === null || x === undefined ? "—" : `$${Number(x).toFixed(2)}`);
const dur = (s) => (s >= 3600 ? `${Math.floor(s / 3600)}h${String(Math.round((s % 3600) / 60)).padStart(2, "0")}` : s >= 60 ? `${Math.round(s / 60)} min` : `${s}s`);
const cell = (s) => String(s ?? "—").replace(/\|/g, "\\|").replace(/\n+/g, " ");

export function renderReport(rep) {
  const { results: R, judge: J } = rep;
  const row = (label, f) => `| ${label} | ${cell(f(R.with))} | ${cell(f(R.without))} |`;
  const testCell = (s) => (s.test ? `${s.test.exit === 0 ? "✓ pass" : `✗ exit ${s.test.exit}`}${s.test.timedOut ? " (timeout)" : ""}` : "—");
  const skill = (s) => (s.skill_runs?.length ? s.skill_runs.map((x) => `${x.status} ${x.passed ?? "?"}/${x.total ?? "?"}` +
    `${x.integrity_blocking ? ` · ${x.integrity_blocking} integrity findings` : ""}`).join("; ") : "—");
  const L = [
    "# Compare — with vs. without smart-long-run", "",
    `- Repository: \`${rep.repo}\` · base \`${rep.base_sha.slice(0, 10)}\` (${rep.base_ref})`,
    `- Date: ${rep.date} · agent model: ${rep.model} · budget per arm: ${money(rep.budget_usd)}, ${dur(rep.timeout_s)}, ${rep.max_turns} turns`,
    `- Branches: \`${R.with.branch}\` · \`${R.without.branch}\` (local, not pushed)`,
    `- Total cost: ${money((R.with.cost_usd || 0) + (R.without.cost_usd || 0) + (J?.cost_usd || 0))}`,
    "", "## Request", "", ...rep.request.split("\n").map((l) => `> ${l}`), "",
  ];
  if (rep.warnings.length) L.push("## Warnings", "", ...rep.warnings.map((w) => `- ⚠ ${w}`), "");
  L.push("## Side by side", "", "| | With skill | Without skill |", "|---|---|---|",
    row("Judge score (blind, 0–10)", (s) => J?.score?.[s.arm]),
    row(`Tests${rep.test_cmd ? ` (\`${rep.test_cmd}\`)` : ""}`, testCell),
    row("How it ended", (s) => s.stop),
    row("Time", (s) => dur(s.duration_s)),
    row("Cost", (s) => money(s.cost_usd)),
    row("Turns", (s) => s.turns),
    row("Files changed (+/−)", (s) => `${s.diff.files} (+${s.diff.added} / −${s.diff.removed})`),
    row("Skill's own run status", skill), "");
  if (J && !J.error) {
    const name = { with: "with skill", without: "without skill", tie: "tie" };
    L.push(`## Judge (${J.model}, blind — saw them as A = ${name[J.shown_as.A]}, B = ${name[J.shown_as.B]})`, "",
      `**Winner: ${name[J.winner]}.** ${J.verdict || ""}`, "");
    if (J.requirements.length) {
      L.push("| Requirement | With skill | Without skill |", "|---|---|---|",
        ...J.requirements.map((q) => `| ${cell(q.requirement)} | ${cell(q.with)} | ${cell(q.without)} |`), "");
    }
    L.push(`- Problems, with skill: ${J.problems.with || "—"}`, `- Problems, without skill: ${J.problems.without || "—"}`, "");
  } else if (J?.error) L.push("## Judge", "", `No verdict: ${J.error}`, "");
  for (const s of [R.with, R.without]) {
    L.push(`## ${s.arm === "with" ? "With" : "Without"} skill`, "", "**Final message**", "", "```", clip(s.final_message, 5000), "```", "",
      "**Files changed**", "", "```", s.diff.stat || "(none)", "```", "");
    if (s.test) L.push(`**Tests** — \`${s.test.cmd}\` → exit ${s.test.exit}`, "", "```", tail(s.test.output, 2500), "```", "");
  }
  L.push("## Inspect", "", "```bash",
    `git diff ${rep.base_sha.slice(0, 10)}..${R.with.branch}`,
    `git diff ${R.without.branch}..${R.with.branch}          # one against the other`,
    `git worktree add ../compare-with ${R.with.branch}       # to run it`,
    `git branch -D ${R.with.branch} ${R.without.branch}      # when done`, "```", "");
  return L.join("\n");
}

// ---------- main ----------

async function main(argv) {
  let o;
  try {
    o = parseArgs(argv);
  } catch (e) {
    console.error(`[compare] ${e.message}`);
    return 2;
  }
  if (o.help || !o.prompt) {
    console.log(fs.readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(2, 21).map((l) => l.replace(/^ \* ?/, "")).join("\n"));
    return o.help ? 0 : 2;
  }
  if (sh("claude", ["--version"], os.tmpdir(), { allowFail: true }).code !== 0) {
    console.error("[compare] the `claude` CLI is not on PATH");
    return 2;
  }
  const root = sh("git", ["rev-parse", "--show-toplevel"], o.repo, { allowFail: true }).out;
  if (!root) {
    console.error(`[compare] ${o.repo} is not inside a git repository`);
    return 2;
  }
  const baseSha = git(root, "rev-parse", "--verify", `${o.base}^{commit}`);
  const id = new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-");
  const outDir = path.resolve(o.out || path.join(root, ".longrun-compare", id));
  const wtRoot = fs.mkdtempSync(path.join(os.tmpdir(), "slr-compare-"));
  const warnings = [];
  if (git(root, "status", "--porcelain")) warnings.push("Your checkout had uncommitted changes; they were NOT part of the comparison (both arms started from the base commit).");

  const ctx = { root, baseSha, ws: {}, branch: {}, restore: {},
    tracked: (p) => sh("git", ["cat-file", "-e", `${baseSha}:${p}`], root, { allowFail: true }).code === 0 };
  const results = {};
  let code = 0;
  try {
    for (const arm of ARMS) {
      ctx.branch[arm] = `slr-compare/${id}/${arm}`;
      ctx.ws[arm] = path.join(wtRoot, arm);
      git(root, "worktree", "add", "-q", "-b", ctx.branch[arm], ctx.ws[arm], baseSha);
    }
    log(`worktrees of ${baseSha.slice(0, 10)} in ${wtRoot}`);
    const removed = neutralize(ctx.ws.without);
    if (removed.length) warnings.push(`Removed from the "without" worktree for the run (restored before its commit): ${removed.join(", ")}.`);
    ctx.restore.without = removed;
    sh("bash", [path.join(SKILL, "scripts/install-hook.sh"), "--env", "claude-code"], ctx.ws.with);
    ctx.restore.with = [".claude/settings.local.json"]; // the hook stays out of the arm's commit

    const testCmd = o.test === "none" ? null : o.test || detectTestCommand(ctx.ws.with);
    if (!testCmd && o.test !== "none") warnings.push("No test command given or detected: the comparison rests on the diffs and the judge. Pass --test.");
    if (o.setup) {
      for (const arm of ARMS) {
        log(`${arm}: setup — ${o.setup}`);
        const s = await shell(o.setup, ctx.ws[arm], 1800);
        if (s.code !== 0) warnings.push(`Setup failed in the "${arm}" worktree (exit ${s.code}): ${clip((s.stderr || s.stdout).trim(), 300)}`);
      }
    }

    const outs = o.sequential ? [] : await Promise.all(ARMS.map((a) => runArm(a, ctx, o)));
    if (o.sequential) for (const a of ARMS) outs.push(await runArm(a, ctx, o));

    for (const res of outs) {
      const arm = res.arm;
      const ws = ctx.ws[arm];
      res.branch = ctx.branch[arm];
      res.skill_runs = skillStatus(ws);
      if (arm === "without") {
        const t = transcript(ws, res.session) || "";
        if (res.skill_runs || /"name":"Skill"[^}]*smart-long-run/.test(t)) {
          warnings.push('The "without" arm used the smart-long-run skill anyway (it is probably installed for your user outside the plugin system): this comparison is not valid.');
        }
      }
      commitArm(arm, ctx);
      res.diff = diffOf(ctx, arm);
      if (testCmd) {
        log(`${arm}: tests — ${testCmd}`);
        const t = await shell(testCmd, ws, 1800);
        res.test = { cmd: testCmd, exit: t.timedOut ? null : t.code, timedOut: t.timedOut, output: `${t.stdout}\n${t.stderr}`.trim() };
      } else res.test = null;
      results[arm] = res;
    }
    for (const arm of ARMS) if (results[arm].stop !== "success") warnings.push(`The "${arm}" arm did not finish normally (${results[arm].stop}).`);

    const judge = o.judgeModel === "none" ? null : await blindJudge(ctx, o, results);
    const rep = { date: new Date().toISOString().slice(0, 16).replace("T", " "), repo: root, base_ref: o.base, base_sha: baseSha,
      model: o.model, budget_usd: o.budgetUsd, timeout_s: o.timeout, max_turns: o.maxTurns, request: o.prompt, test_cmd: testCmd,
      warnings, results, judge };
    fs.mkdirSync(outDir, { recursive: true });
    const lean = structuredClone(rep);
    for (const a of ARMS) delete lean.results[a].diff.patch;
    fs.writeFileSync(path.join(outDir, "results.json"), JSON.stringify(lean, null, 2));
    fs.writeFileSync(path.join(outDir, "COMPARE.md"), renderReport(rep));
    for (const a of ARMS) fs.writeFileSync(path.join(outDir, `${a}.diff`), results[a].diff.patch);
    excludeFromGit(root, outDir);
    const J = judge && !judge.error ? ` · judge: ${judge.winner} (with ${judge.score.with ?? "?"} / without ${judge.score.without ?? "?"})` : "";
    log(`done${J}`);
    console.log(`REPORT ${path.join(outDir, "COMPARE.md")}`);
  } catch (e) {
    console.error(`[compare] ${e.stack || e.message}`);
    code = 1;
  } finally {
    for (const arm of ARMS) {
      if (!ctx.ws[arm] || o.keep) continue;
      sh("git", ["worktree", "remove", "--force", ctx.ws[arm]], root, { allowFail: true });
    }
    sh("git", ["worktree", "prune"], root, { allowFail: true });
    if (!o.keep) fs.rmSync(wtRoot, { recursive: true, force: true });
    else log(`worktrees kept in ${wtRoot}`);
  }
  return code;
}

function excludeFromGit(root, outDir) {
  const rel = path.relative(root, outDir);
  if (rel.startsWith("..") || path.isAbsolute(rel)) return;
  const top = `${rel.split(path.sep)[0]}/`;
  const f = path.resolve(root, git(root, "rev-parse", "--git-common-dir"), "info", "exclude");
  const cur = fs.existsSync(f) ? fs.readFileSync(f, "utf8") : "";
  if (!cur.split("\n").includes(top)) {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.appendFileSync(f, `${cur && !cur.endsWith("\n") ? "\n" : ""}${top}\n`);
  }
}

if (isMain(import.meta.url)) main(process.argv.slice(2)).then((c) => { process.exitCode = c; });
