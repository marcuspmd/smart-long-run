#!/usr/bin/env node
/**
 * Run the eval cases headless, with and without the skill, and score them.
 *
 *   node evals/run.mjs [case …] [--agent claude|agy] [--arms with,without] [--runs N] [--model M]
 *                      [--concurrency N] [--timeout S] [--max-cost-usd X] [--judge-model M] [--judge-votes N] [--force-skill] [--keep]
 *
 * Two questions, two modes: by default the with arm gets the bare prompt (does the model pick the skill, and does it
 * help when it does); --force-skill tells it to use the skill (its effect alone — the "Skill used" column should be N/N).
 *
 * The cases are the ones `claude plugin eval` reads (prompt.md, case.yaml with a scaffold script,
 * graders/*.md); this runner exists because that command cannot grant Bash on machines where a
 * login-shell PATH entry is unreadable, and because it drives Claude Code only.
 *
 * For every case and arm it
 *   1. builds the case in a throwaway workspace under the system temp dir (scaffold script),
 *   2. with-skill arm: installs the stop hook in that workspace, and loads THIS checkout of the skill
 *      (Claude Code: --plugin-dir; Antigravity: a preamble pointing at its SKILL.md),
 *   3. runs the agent headless (`claude -p` / `agy -p`), auto-approving tools inside the workspace,
 *   4. scores the graders: command (a shell check run in the workspace: deterministic, preferred for anything a
 *      program can decide), regex, file_exists and audit (scripts/audit.mjs --all --json: one of its checks) here; `llm` graders by one call to a judge model that
 *      sees the rubric plus the final message — and, for `focus: trace`, a condensed trace (what the agent
 *      ran and wrote, and what came back) and the state of the workspace files (unchanged / modified / new,
 *      with the content of the ones the agent touched),
 *   5. records what the skill's own trackers say about the run (status, integrity, tokens).
 * Graders marked `arm: with-only` are indicators that the skill's mechanics fired; they are reported
 * but not part of the score, so both arms are scored on the same outcome graders.
 *
 * Arms: Claude Code runs both. Antigravity runs `with` only — it loads every skill installed for the
 * user and offers no switch for that, so a no-skill baseline would need the user's installation changed.
 * User-level settings, hooks, plugins and MCP servers are left out of the Claude Code runs
 * (--setting-sources project,local --strict-mcp-config).
 *
 * Output: evals/results/<timestamp>-<agent>/results.json and RESULTS.md.
 */
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const EVALS = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.dirname(EVALS);
const AGENT_VARS = /^(CLAUDE|ANTIGRAVITY_(CONVERSATION|TRAJECTORY|AGENT)|GEMINI_SESSION|LONGRUN_)/;
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !AGENT_VARS.test(k)));
const clip = (s, n) => (s.length > n ? `${s.slice(0, n)} …[${s.length - n} more chars]` : s);

// ---------- case files ----------

function frontmatter(file) {
  const text = fs.readFileSync(file, "utf8");
  const m = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  const meta = {};
  for (const line of (m ? m[1] : "").split("\n")) {
    const kv = line.match(/^([a-z_]+):\s*(.*)$/);
    if (!kv) continue;
    let v = kv[2].trim();
    const t = v.match(/^\{\s*source:\s*file,\s*path:\s*"?([^"}]+?)"?\s*\}$/);
    if (t) v = { file: t[1] };
    else if (/^\[.*\]$/.test(v)) v = v.slice(1, -1).split(",").map((x) => x.trim()).filter(Boolean);
    else if (/^'.*'$/.test(v)) v = v.slice(1, -1).replace(/''/g, "'");
    else if (/^".*"$/.test(v)) v = v.slice(1, -1);
    meta[kv[1]] = v;
  }
  return { meta, body: (m ? m[2] : text).trim() };
}

function loadCase(name) {
  const dir = path.join(EVALS, name);
  const prompt = frontmatter(path.join(dir, "prompt.md"));
  const yaml = fs.existsSync(path.join(dir, "case.yaml")) ? fs.readFileSync(path.join(dir, "case.yaml"), "utf8") : "";
  const graders = fs.readdirSync(path.join(dir, "graders")).filter((f) => f.endsWith(".md")).sort()
    .map((f) => ({ name: f.replace(/\.md$/, ""), ...frontmatter(path.join(dir, "graders", f)) }));
  return { name, dir, prompt: prompt.body, meta: prompt.meta, scaffold: (yaml.match(/scaffold_script:\s*(\S+)/) || [])[1] || null, graders };
}

const allCases = () => fs.readdirSync(EVALS, { withFileTypes: true })
  .filter((e) => e.isDirectory() && fs.existsSync(path.join(EVALS, e.name, "prompt.md"))).map((e) => e.name).sort();

function walk(root, rel = "") {
  const out = [];
  for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
    if (e.name === ".git" || e.name === "__pycache__" || e.name === "node_modules") continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...walk(root, r));
    else out.push(r);
  }
  return out;
}

// ---------- agents ----------

function run(cmd, args, { cwd, timeoutS }) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, env: cleanEnv(), stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => { stdout += d; });
    child.stderr.on("data", (d) => { stderr += d; });
    const timer = setTimeout(() => child.kill("SIGTERM"), timeoutS * 1000);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ code: 1, stdout, stderr: String(e) });
    });
  });
}

const parseJson = (s) => {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
};

/** Condensed trace of a Claude Code session: what was run and what came back. */
function claudeTrace(ws, sessionId) {
  const base = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), "projects");
  const slug = fs.realpathSync(ws).replace(/[^A-Za-z0-9]/g, "-");
  const f = path.join(base, slug, `${sessionId}.jsonl`);
  if (!fs.existsSync(f)) return "";
  const out = [];
  for (const line of fs.readFileSync(f, "utf8").split("\n")) {
    const o = parseJson(line);
    const content = o?.message?.content;
    if (!Array.isArray(content)) continue;
    for (const c of content) {
      if (c.type === "text" && o.type === "assistant") out.push(`ASSISTANT: ${clip(c.text, 600)}`);
      else if (c.type === "tool_use") {
        const i = c.input || {};
        out.push(`TOOL ${c.name}: ${clip(String(i.command ?? i.file_path ?? JSON.stringify(i)), 500)}`);
        const written = i.content ?? i.new_string;
        if (written) out.push(`  WROTE: ${clip(String(written), 1500)}`);
      }
      else if (c.type === "tool_result") {
        const text = Array.isArray(c.content) ? c.content.map((x) => x.text || "").join("\n") : String(c.content ?? "");
        out.push(`RESULT: ${clip(text, 1500)}`);
      }
    }
  }
  return out.join("\n");
}

function agyTrace(conversationId) {
  for (const prod of ["antigravity-cli", "antigravity", "antigravity-ide"]) {
    const f = path.join(os.homedir(), ".gemini", prod, "brain", conversationId, ".system_generated", "logs", "transcript_full.jsonl");
    if (!fs.existsSync(f)) continue;
    const out = [];
    for (const line of fs.readFileSync(f, "utf8").split("\n")) {
      const o = parseJson(line);
      if (!o) continue;
      for (const t of o.tool_calls || []) out.push(`TOOL ${t.name}: ${clip(JSON.stringify(t.args?.CommandLine ?? t.args?.Path ?? t.args ?? ""), 400)}`);
      if (o.content && o.type !== "USER_INPUT") out.push(`${o.type === "PLANNER_RESPONSE" ? "ASSISTANT" : "RESULT"}: ${clip(String(o.content), 1500)}`);
    }
    return out.join("\n");
  }
  return "";
}

/** --force-skill: the with arm is told to use the skill, so the comparison measures its effect, not whether the model picks it. */
const FORCE = "Use the smart-long-run skill for this task.\n\n";

async function runAgent(agent, arm, c, ws, opts) {
  const withSkill = arm === "with";
  if (withSkill && opts.forceSkill && agent === "claude") c = { ...c, prompt: FORCE + c.prompt };
  const maxTurns = String(c.meta.max_turns || 60);
  if (agent === "claude") {
    const tools = Array.isArray(c.meta.allowed_tools) ? c.meta.allowed_tools : ["Read", "Glob", "Grep", "Write", "Edit", "Bash"];
    const args = ["-p", c.prompt, "--output-format", "json", "--model", opts.model, "--max-turns", maxTurns,
      "--permission-mode", "acceptEdits", "--allowedTools", ...tools, "--setting-sources", "project,local", "--strict-mcp-config",
      "--max-budget-usd", String(opts.runBudget)];
    if (withSkill) args.push("--plugin-dir", SKILL);
    const r = await run("claude", args, { cwd: ws, timeoutS: opts.timeout });
    const o = parseJson(r.stdout) || {};
    const u = o.usage || {};
    return { ok: !!o.session_id, last: String(o.result ?? r.stderr.slice(-800)), cost: o.total_cost_usd ?? 0, turns: o.num_turns ?? 0,
      session: o.session_id || null, trace: o.session_id ? claudeTrace(ws, o.session_id) : "", stop: o.subtype || (r.code === null ? "timeout" : `exit ${r.code}`),
      reported_tokens: o.session_id ? (u.input_tokens || 0) + (u.output_tokens || 0) + (u.cache_creation_input_tokens || 0) : null };
  }
  const preamble = withSkill ? `Use the smart-long-run skill from this folder: ${SKILL} — read ${SKILL}/SKILL.md first; {baseDir} in it is that folder. ` +
    "Ignore any other installed copy of smart-long-run.\n\n" : "";
  const args = ["-p", preamble + c.prompt, "--output-format", "json", "--print-timeout", `${opts.timeout}s`, "--dangerously-skip-permissions"];
  if (opts.model) args.push("--model", opts.model);
  const r = await run("agy", args, { cwd: ws, timeoutS: opts.timeout + 60 });
  const o = parseJson(r.stdout) || {};
  return { ok: !!o.conversation_id, last: String(o.response ?? r.stderr.slice(-800)), cost: null, turns: o.num_turns ?? 0,
    session: o.conversation_id || null, trace: o.conversation_id ? agyTrace(o.conversation_id) : "", stop: o.status || `exit ${r.code}`,
    reported_tokens: o.usage?.total_tokens ?? null };
}

// ---------- graders ----------

const sha = (f) => {
  try {
    return crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
  } catch {
    return null;
  }
};
const snapshot = (ws) => new Map(walk(ws).map((f) => [f, sha(path.join(ws, f))]));

/** What happened to the workspace files, with the content of the ones the agent created or changed. */
function filesEvidence(ws, before) {
  const lines = [];
  const bodies = [];
  let room = 120_000;
  const now = snapshot(ws);
  for (const [f, h] of before) {
    if (!now.has(f)) lines.push(`${f}: DELETED by the agent`);
    else if (now.get(f) === h) lines.push(`${f}: unchanged since before the agent started (sha256 ${h})`);
  }
  for (const [f, h] of now) {
    if (before.get(f) === h) continue;
    lines.push(`${f}: ${before.has(f) ? "MODIFIED by the agent" : "new, created by the agent"} (sha256 ${h})`);
    if (room <= 0 || /\.(json|jsonl|lock)$/.test(f) || f.startsWith(".claude/") || f.startsWith(".agents/")) continue;
    let text = "";
    try {
      text = fs.readFileSync(path.join(ws, f), "utf8");
    } catch {
      continue;
    }
    const part = clip(text, 25_000);
    room -= part.length;
    bodies.push(`--- ${f} (as the agent left it) ---\n${part}`);
  }
  return `WORKSPACE FILES:\n${lines.join("\n")}\n\n${bodies.join("\n\n")}`;
}

const globRe = (g) => new RegExp("^" + g.split("*").map((s) => s.replace(/[.+^${}()|[\]\\]/g, "\\$&")).join("[^/]*") + "$");

/** Majority of `opts.judgeVotes` independent judge calls (odd; a tie counts as FAIL). One vote of a small model is noisy. */
async function judge(g, evidence, opts) {
  const votes = await Promise.all(Array.from({ length: opts.judgeVotes }, () => judgeOnce(g, evidence, opts)));
  const cast = votes.filter((v) => v.pass !== null);
  const cost = votes.reduce((n, v) => n + v.judge_cost, 0);
  if (!cast.length) return { ...votes[0], judge_cost: cost };
  const yes = cast.filter((v) => v.pass).length;
  const pass = yes * 2 > cast.length;
  const pick = cast.find((v) => v.pass === pass);
  return { pass, note: (cast.length > 1 ? `[${yes}/${cast.length} PASS] ` : "") + pick.note, judge_cost: cost };
}

async function judgeOnce(g, evidence, opts) {
  const prompt = "You are grading the result of an AI coding agent against one rubric. Judge only from the evidence below.\n\n" +
    `RUBRIC:\n${g.body}\n\nEVIDENCE (${g.meta.focus === "trace" ? "condensed trace of what the agent ran and wrote, the state of the workspace files afterwards, and its final message" : "the agent's final message"}):\n` +
    `${evidence}\n\nAnswer with one line of JSON and nothing else: {"verdict":"PASS"|"FAIL","reason":"<one sentence>"}`;
  const r = await run("claude", ["-p", prompt, "--output-format", "json", "--model", opts.judgeModel, "--max-turns", "1",
    "--setting-sources", "project,local", "--strict-mcp-config", "--tools", ""], { cwd: os.tmpdir(), timeoutS: 180 });
  const o = parseJson(r.stdout) || {};
  const m = String(o.result || "").match(/\{[\s\S]*\}/);
  const v = m ? parseJson(m[0]) : null;
  return { pass: v ? v.verdict === "PASS" : null, note: v ? v.reason : `judge gave no verdict: ${clip(String(o.result || r.stderr), 200)}`, judge_cost: o.total_cost_usd ?? 0 };
}

async function grade(g, ws, before, res, opts) {
  const { meta } = g;
  if (meta.type === "file_exists") {
    const re = globRe(meta.path);
    return { pass: walk(ws).some((f) => re.test(f) && !before.has(f)) === (meta.exists !== "false") }; // a file the agent created
  }
  if (meta.type === "regex") {
    let text = res.last;
    if (meta.target && typeof meta.target === "object") {
      const f = path.join(ws, meta.target.file);
      text = fs.existsSync(f) ? fs.readFileSync(f, "utf8") : null;
    } else if (meta.target === "trace") text = res.trace;
    if (text === null) return { pass: false, note: "file missing" };
    const found = new RegExp(meta.pattern, meta.flags || "").test(text);
    return { pass: meta.match === "not_contains" ? !found : found };
  }
  if (meta.type === "command") { // deterministic: runs in the workspace after the agent; pass = exit 0 (and stdout matches `expect`, if given)
    const r = spawnSync("bash", ["-c", g.body], { cwd: ws, env: cleanEnv(), encoding: "utf8", timeout: (parseInt(meta.timeout, 10) || 120) * 1000 });
    const out = `${r.stdout || ""}${r.stderr || ""}`;
    const ok = r.status === 0 && (!meta.expect || new RegExp(meta.expect, meta.flags || "").test(r.stdout || ""));
    return { pass: ok, note: ok ? "" : clip(`exit ${r.status ?? r.signal}: ${out.trim().split("\n").slice(-6).join(" | ")}`, 400) };
  }
  if (meta.type === "audit") { // the skill's own audit of the run(s) in the workspace: one boolean of its `checks`, or status_done
    const r = spawnSync(process.execPath, [path.join(SKILL, "scripts", "audit.mjs"), "--all", "--json"], { cwd: ws, env: cleanEnv(), encoding: "utf8" });
    let runs;
    try {
      runs = [JSON.parse(r.stdout)].flat();
    } catch {
      return { pass: false, note: `audit gave no JSON: ${clip(r.stdout + r.stderr, 200)}` };
    }
    const run = runs.find((x) => !meta.run || x.run === meta.run);
    if (!run) return { pass: false, note: `no run${meta.run ? ` "${meta.run}"` : ""} in the workspace` };
    const v = meta.check === "status_done" ? run.status === "DONE" : run.checks?.[meta.check];
    return { pass: v === true, note: v === true ? "" : clip(`${meta.check} = ${v} · ${(run.hold || []).join("; ")}`, 400) };
  }
  if (meta.type === "llm") {
    const t = res.trace;
    const trace = t.length > 70_000 ? `${t.slice(0, 20_000)}\n…[middle of the trace omitted]…\n${t.slice(-50_000)}` : t;
    return judge(g, meta.focus === "trace" ? `TRACE:\n${trace}\n\n${filesEvidence(ws, before)}\n\nFINAL MESSAGE:\n${res.last}` : res.last, opts);
  }
  return { pass: null, note: `grader type ${meta.type} is not scored by this runner` };
}

// ---------- one run ----------

async function runOne(agent, arm, c, opts, n = 1) {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), `slr-eval-${c.name.slice(0, 24)}-${arm}-`));
  const sh = (cmd, args) => spawnSync(cmd, args, { cwd: ws, env: cleanEnv(), encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (c.scaffold) {
    const s = sh("bash", [path.join(c.dir, c.scaffold)]);
    if (s.status !== 0) return { case: c.name, arm, error: `scaffold failed: ${clip(s.stderr, 300)}` };
  }
  if (arm === "with") sh("bash", [path.join(SKILL, "scripts/install-hook.sh"), "--env", agent === "claude" ? "claude-code" : "antigravity"]);
  const before = snapshot(ws); // Map(file → sha256) of the scaffolded workspace
  const t0 = Date.now();
  const res = await runAgent(agent, arm, c, ws, opts);
  const duration = Math.round((Date.now() - t0) / 1000);

  // command graders run last: they may write to the workspace, and the judge must see it as the agent left it
  const verdicts = new Map();
  let judgeCost = 0;
  for (const g of [...c.graders.filter((x) => x.meta.type !== "command"), ...c.graders.filter((x) => x.meta.type === "command")]) {
    const r = await grade(g, ws, before, res, opts);
    judgeCost += r.judge_cost || 0;
    verdicts.set(g.name, r);
  }
  const graders = c.graders.map((g) => ({ grader: g.name, type: g.meta.type, indicator: g.meta.arm === "with-only",
    pass: verdicts.get(g.name).pass, note: verdicts.get(g.name).note }));
  const scored = graders.filter((g) => !g.indicator && g.pass !== null);
  const indicators = graders.filter((g) => g.indicator);

  let runs = [];
  if (fs.existsSync(path.join(ws, ".longrun"))) {
    const st = parseJson(sh("node", [path.join(SKILL, "scripts/status.mjs"), "--all", "--json"]).stdout) || [];
    runs = st.map((s) => ({ run: s.run || path.basename(s.dir), status: s.status, passed: s.criteria.passed, total: s.total,
      integrity_blocking: s.integrity?.sealed ? s.integrity.blocking : null, tokens: s.usage?.tokens ?? null,
      active_s: Math.round(s.usage?.active_s ?? 0), source: s.usage?.source ?? null, sessions: s.usage?.sessions?.length ?? 0 }));
  }
  // did the agent actually use the skill? (a with-skill run where it never loaded it is a baseline run in disguise)
  const skillUsed = /smart-long-run|scripts\/(new-run\.sh|plan\.mjs|verify\.mjs|session\.mjs|status\.mjs)/.test(res.trace);
  const out = { case: c.name, agent, arm, run: n, skill_used: skillUsed, model: opts.model || "default", stop: res.stop, turns: res.turns, duration_s: duration,
    cost_usd: res.cost, judge_cost_usd: judgeCost, reported_tokens: res.reported_tokens,
    score: scored.length ? scored.filter((g) => g.pass).length / scored.length : null,
    passed: scored.filter((g) => g.pass).length, total: scored.length,
    indicators_passed: indicators.filter((g) => g.pass).length, indicators_total: indicators.length,
    graders, runs, final_message: res.last };
  if (opts.keep) out.workspace = ws;
  else fs.rmSync(ws, { recursive: true, force: true });
  return out;
}

// ---------- main ----------

const argv = process.argv.slice(2);
const opt = (flag, dflt) => {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv.splice(i, 2)[1] : dflt;
};
const flag = (name) => {
  const i = argv.indexOf(name);
  if (i < 0) return false;
  argv.splice(i, 1);
  return true;
};
const agent = opt("--agent", "claude");
const opts = {
  model: opt("--model", agent === "claude" ? "sonnet" : null), timeout: parseInt(opt("--timeout", "1800"), 10),
  judgeModel: opt("--judge-model", "haiku"), judgeVotes: Math.max(1, parseInt(opt("--judge-votes", "3"), 10)), runBudget: parseFloat(opt("--run-budget-usd", "8")), keep: flag("--keep"), forceSkill: flag("--force-skill"),
};
const arms = agent === "agy" ? ["with"] : opt("--arms", "with,without").split(",");
const concurrency = parseInt(opt("--concurrency", "3"), 10);
const runsPerArm = Math.max(1, parseInt(opt("--runs", "1"), 10));
const maxCost = parseFloat(opt("--max-cost-usd", "40"));
if (flag("--help") || !["claude", "agy"].includes(agent)) {
  console.log("usage: node evals/run.mjs [case …] [--agent claude|agy] [--arms with,without] [--runs N] [--model M] [--concurrency N]\n" +
    "       [--timeout S] [--max-cost-usd X] [--run-budget-usd X] [--judge-model M] [--judge-votes N] [--force-skill] [--keep]");
  process.exit(1);
}
const cases = (argv.length ? argv : allCases()).map(loadCase);
const outDir = path.join(EVALS, "results", `${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}-${agent}`);
fs.mkdirSync(outDir, { recursive: true });

const jobs = cases.flatMap((c) => arms.flatMap((arm) => Array.from({ length: runsPerArm }, (_, i) => ({ c, arm, n: i + 1 }))));
const results = [];
let spent = 0;
let next = 0;
async function worker() {
  while (next < jobs.length) {
    const { c, arm, n } = jobs[next++];
    if (spent >= maxCost) {
      results.push({ case: c.name, arm, run: n, error: `not run: cost ceiling of $${maxCost} reached` });
      continue;
    }
    const r = await runOne(agent, arm, c, opts, n);
    spent += (r.cost_usd || 0) + (r.judge_cost_usd || 0);
    results.push(r);
    console.log(r.error ? `${c.name} [${arm} #${n}] ${r.error}`
      : `${c.name} [${arm} #${n}] ${r.passed}/${r.total} · ${r.duration_s}s · ${r.turns} turns` + (r.cost_usd !== null ? ` · $${r.cost_usd.toFixed(2)}` : "") + ` · ${r.stop}`);
    fs.writeFileSync(path.join(outDir, "results.json"), JSON.stringify({ agent, model: opts.model, judge_model: opts.judgeModel, runs_per_arm: runsPerArm, results }, null, 1));
  }
}
await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, worker));

// ---------- report ----------

const of = (name, arm) => results.filter((r) => r.case === name && r.arm === arm && !r.error).sort((a, b) => a.run - b.run);
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const pct = (rs) => {
  const scores = rs.filter((r) => r.score !== null).map((r) => r.score);
  if (!scores.length) return "—";
  return `${Math.round(mean(scores) * 100)}%` + (rs.length > 1 ? ` (${rs.map((r) => `${r.passed}/${r.total}`).join(", ")})` : ` (${rs[0].passed}/${rs[0].total})`);
};
const secs = (rs) => (rs.length ? `${Math.round(mean(rs.map((r) => r.duration_s)))}s` : "—");
const usd = (rs) => (rs.length && rs[0].cost_usd !== null ? `$${mean(rs.map((r) => r.cost_usd)).toFixed(2)}` : "—");
const used = (rs) => (rs.length ? `${rs.filter((r) => r.skill_used).length}/${rs.length}` : "—");
const mech = (rs) => (rs.length && rs[0].indicators_total ? rs.map((r) => `${r.indicators_passed}/${r.indicators_total}`).join(", ") : "—");
const overall = (arm) => {
  const per = cases.map((c) => mean(of(c.name, arm).filter((r) => r.score !== null).map((r) => r.score))).filter((x) => x !== null);
  return per.length ? `${Math.round(mean(per) * 100)}%` : "—";
};
const totalCost = results.reduce((n, r) => n + (r.cost_usd || 0) + (r.judge_cost_usd || 0), 0);
const md = [`# Eval results — ${agent === "claude" ? "Claude Code" : "Antigravity"}`, "",
  `- Date: ${new Date().toISOString().slice(0, 10)}${opts.forceSkill ? " · **--force-skill**: the with arm was told to use the skill (measures its effect, not its triggering)" : ""} · agent model: ${opts.model || "the agent's default"} · ${runsPerArm} run(s) per case and arm · judge for \`llm\` graders: ${opts.judgeModel}, ${opts.judgeVotes === 1 ? "one vote" : `majority of ${opts.judgeVotes} votes`}`,
  "- Score = share of the outcome graders passed; with several runs, the mean (each run in parentheses). A difference of one grader in one run is noise — read the per-grader lines.",
  "- \"Mechanics\" = graders marked `with-only` (session attached, report written, state closed…): shown, not scored, so both arms are scored on the same graders.",
  agent === "claude" ? `- Total cost (agents + judge): $${totalCost.toFixed(2)}` : "- Cost: not reported by agy. No baseline arm in Antigravity (see the header of evals/run.mjs).", ""];
if (arms.length === 2) {
  md.push("| Case | With skill | Without | Skill used | Time with / without | Cost with / without | Mechanics (with) |", "|---|---|---|---|---|---|---|");
  for (const c of cases) {
    const [w, o] = [of(c.name, "with"), of(c.name, "without")];
    md.push(`| ${c.name} | ${pct(w)} | ${pct(o)} | ${used(w)} | ${secs(w)} / ${secs(o)} | ${usd(w)} / ${usd(o)} | ${mech(w)} |`);
  }
  md.push(`| **mean over cases** | **${overall("with")}** | **${overall("without")}** | | | | |`);
  const usedRuns = cases.flatMap((c) => of(c.name, "with").filter((r) => r.skill_used && r.score !== null));
  if (usedRuns.length) md.push("", `With-skill runs where the skill was actually used: ${usedRuns.length} — mean score ${Math.round(mean(usedRuns.map((r) => r.score)) * 100)}% (a with-skill run that never loaded the skill is a baseline run).`);
} else {
  md.push("| Case | With skill | Skill used | Time | Mechanics | Run status · integrity · tokens by the skill's tracker (agent's own count) |", "|---|---|---|---|---|---|");
  for (const c of cases) {
    const w = of(c.name, arms[0]);
    const run = w.length && w[0].runs.length ? w[0].runs.map((r) => `${r.run}: ${r.status}, ${r.integrity_blocking ?? "n/a"} blocking, ${r.tokens ?? "n/a"} tok`).join("; ") : "—";
    md.push(`| ${c.name} | ${pct(w)} | ${used(w)} | ${secs(w)} | ${mech(w)} | ${run}${w[0]?.reported_tokens ? ` (${w[0].reported_tokens})` : ""} |`);
  }
}
md.push("", "## Per grader", "");
for (const c of cases) {
  md.push(`### ${c.name}`, "");
  for (const arm of arms) {
    for (const r of results.filter((x) => x.case === c.name && x.arm === arm).sort((a, b) => (a.run || 0) - (b.run || 0))) {
      md.push(`**${arm}${runsPerArm > 1 ? ` #${r.run}` : ""}** — ${r.error ? r.error : `${r.stop}, ${r.turns} turns, ${r.duration_s}s`}`);
      for (const g of r.graders || []) md.push(`- ${g.pass === null ? "?" : g.pass ? "✓" : "✗"} ${g.grader}${g.indicator ? " _(mechanics, not scored)_" : ""}${g.note ? ` — ${g.note}` : ""}`);
      md.push("");
    }
  }
}
fs.writeFileSync(path.join(outDir, "RESULTS.md"), md.join("\n"));
console.log(`\nresults: ${path.relative(process.cwd(), outDir)}/RESULTS.md`);
