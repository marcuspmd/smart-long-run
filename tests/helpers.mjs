/** Fixtures for the script tests: a temporary project with a state dir and fake agent transcripts (Claude Code, Gemini CLI, Antigravity, Codex). */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fmtLocal } from "../scripts/lib.mjs";

export const SCRIPTS = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "scripts");
export const T0 = new Date(Date.UTC(2026, 10, 15, 12, 0)); // fixed reference time for every fixture
export const minutes = (n) => n * 60_000;
export const at = (ms) => new Date(T0.getTime() + ms);
export const local = (d) => fmtLocal(d);
const iso = (d) => d.toISOString().replace(/\.\d{3}Z$/, ".000Z");

export const user = (d) => ({ type: "user", timestamp: iso(d), message: { role: "user", content: "x" } });

export function assistant(d, mid, { model = "flash", i = 10, o = 100, cw = 1000, cr = 5000 } = {}) {
  return { type: "assistant", timestamp: iso(d),
    message: { id: mid, model, role: "assistant",
      usage: { input_tokens: i, output_tokens: o, cache_creation_input_tokens: cw, cache_read_input_tokens: cr } } };
}

const STATE = ({ phase, status, started, budget_time, budget_tokens, budget_since, gate = "pending" }) => `# State

run: fixture
phase: ${phase}
status: ${status}
mode: lean
verification_round: 0
max_rounds: 5
gate: ${gate}
started: ${started}
budget_time: ${budget_time}
budget_tokens: ${budget_tokens}
budget_since: ${budget_since}
stop_reason: none
updated: ${started}

## In progress
T1

## Next step
T2
`;

// variables an agent (or an outer test run) may have set: cleared so every test starts from "no agent"
const AGENT_KEYS = ["CLAUDECODE", "CLAUDE_CODE_SESSION_ID", "CLAUDE_PROJECT_DIR", "GEMINI_CLI", "GEMINI_SESSION_ID",
  "GEMINI_PROJECT_DIR", "GEMINI_CLI_HOME", "ANTIGRAVITY_CONVERSATION_ID", "CODEX_THREAD_ID", "CODEX_HOME", "LONGRUN_ENV", "LONGRUN_SESSION", "LONGRUN_RUN",
  "LONGRUN_DIR", "LONGRUN_MAX_CONTINUES", "LONGRUN_MAX_CONTINUES_TOTAL"];
const ENV_KEYS = ["HOME", "USERPROFILE", "CLAUDE_CONFIG_DIR", ...AGENT_KEYS];

/** Gemini CLI records: header, user and model messages (tokens as the CLI stores them: input includes cached). */
export const gHeader = (sessionId, extra = {}) => ({ sessionId, projectHash: "h", startTime: iso(T0), lastUpdated: iso(T0), kind: "main", ...extra });
export const gUser = (d, id) => ({ id, timestamp: iso(d), type: "user", content: "x" });
export const gModel = (d, id, { model = "gemini-3.8-flash", input = 1000, output = 50, cached = 400, thoughts = 30, tool = 20 } = {}) =>
  ({ id, timestamp: iso(d), type: "gemini", content: "y", model,
    tokens: { input, output, cached, thoughts, tool, total: input + output + thoughts + tool } });

/** Antigravity transcript steps. */
const secs = (d) => d.toISOString().replace(/\.\d{3}Z$/, "Z");
export const aUser = (d, step) => ({ step_index: step, source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", created_at: secs(d), content: "x" });
export const aModel = (d, step, { model = "gemini-3.8-flash-medium", input = 2000, cache_read = 25000, output = 60, extra = {} } = {}) =>
  ({ step_index: step, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: secs(d), model,
    input_tokens: input, cache_read_tokens: cache_read, output_tokens: output, ...extra });
export const aTool = (d, step, content = "ok") => ({ step_index: step, source: "MODEL", type: "GENERIC", status: "DONE", created_at: secs(d), content });

/** Codex rollout records. Token counts are the thread's cumulative totals, as Codex writes them. */
export const cMeta = (id, { parent = null } = {}) => ({ timestamp: iso(T0), type: "session_meta",
  payload: { id, timestamp: iso(T0), cwd: "/proj", originator: "codex_cli_rs", cli_version: "0.162.0", instructions: "…",
    source: parent ? { subagent: { thread_spawn: { parent_thread_id: parent, depth: 1 } } } : "cli" } });
export const cTurn = (d, model = "gpt-5.5-codex") => ({ timestamp: iso(d), type: "turn_context", payload: { cwd: "/proj", model } });
export const cUser = (d) => ({ timestamp: iso(d), type: "event_msg", payload: { type: "user_message", message: "x" } });
export const cItem = (d) => ({ timestamp: iso(d), type: "response_item", payload: { type: "message", role: "assistant", content: [] } });
export const cTokens = (d, { input = 0, cached = 0, output = 0, reasoning = 0 } = {}) => ({ timestamp: iso(d), type: "event_msg",
  payload: { type: "token_count", rate_limits: {}, info: { model_context_window: 272000,
    total_token_usage: { input_tokens: input, cached_input_tokens: cached, output_tokens: output, reasoning_output_tokens: reasoning, total_tokens: input + output },
    last_token_usage: { input_tokens: 0, cached_input_tokens: 0, output_tokens: 0, reasoning_output_tokens: 0, total_tokens: 0 } } } });

/** Temporary HOME / CLAUDE_CONFIG_DIR / project; no real config or transcript is touched. Call cleanup() after. */
export function project() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "slr-test-"));
  const p = {
    tmp,
    home: path.join(tmp, "home"),
    claude: path.join(tmp, "claude"),
    root: path.join(tmp, "proj"),
  };
  p.state = path.join(p.root, ".longrun");
  for (const d of [p.home, p.claude, p.state]) fs.mkdirSync(d, { recursive: true });
  const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  process.env.HOME = p.home;
  process.env.USERPROFILE = p.home;
  process.env.CLAUDE_CONFIG_DIR = p.claude;
  for (const k of AGENT_KEYS) delete process.env[k];
  fs.writeFileSync(path.join(p.state, "LOG.md"), "# Log\n");
  fs.writeFileSync(path.join(p.state, "DONE.md"), "# Done criteria\n\n- [ ] D1 (R1) — x | verify: true | attempts: 0\n");

  p.cleanup = () => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  };

  // gate defaults to "pending": the contract is not sealed, so integrity checks stay out of unrelated tests
  p.writeState = ({ phase = "execution", status = "IN_PROGRESS", started = T0, budget_time = "none",
    budget_tokens = "none", budget_since = "", gate = "pending" } = {}) =>
    fs.writeFileSync(path.join(p.state, "STATE.md"),
      STATE({ phase, status, started: local(started), budget_time, budget_tokens, budget_since, gate }));

  p.projectDir = () => {
    const pd = path.join(p.claude, "projects", p.root.replace(/[^A-Za-z0-9]/g, "-"));
    fs.mkdirSync(pd, { recursive: true });
    return pd;
  };

  p.writeTranscript = (sid, entries, { subagent = null, meta = null } = {}) => {
    const pd = p.projectDir();
    let f;
    if (subagent) {
      f = path.join(pd, sid, "subagents", `agent-${subagent}.jsonl`);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      if (meta) fs.writeFileSync(f.replace(/\.jsonl$/, ".meta.json"), JSON.stringify(meta));
    } else {
      f = path.join(pd, `${sid}.jsonl`);
    }
    fs.appendFileSync(f, entries.map((e) => JSON.stringify(e) + "\n").join(""));
    return f;
  };

  /** Attach sessions to the run: ids (Claude Code) or {id, provider, transcript} objects. `dir` defaults to the flat state dir. */
  p.registerIn = (dir, ...sessions) =>
    fs.writeFileSync(path.join(dir, "usage.json"), JSON.stringify({ sessions: sessions.map((x) => (typeof x === "string" ? { id: x } : x)), phases: [] }));
  p.register = (...sessions) => p.registerIn(p.state, ...sessions);
  p.meta = (dir = p.state) => JSON.parse(fs.readFileSync(path.join(dir, "usage.json"), "utf8"));

  /** ~/.gemini/tmp/<project>/chats/session-<ts>-<id8>.jsonl (or .json legacy; or chats/<parent>/<id>.jsonl for a subagent). */
  p.writeGemini = (sid, records, { legacy = false, parent = null, stamp = "2026-11-15T12-00", proj = "proj-1" } = {}) => {
    const chats = path.join(p.home, ".gemini", "tmp", proj, "chats");
    const f = parent ? path.join(chats, parent, `${sid}.jsonl`)
      : path.join(chats, `session-${stamp}-${sid.slice(0, 8)}.${legacy ? "json" : "jsonl"}`);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    if (legacy) {
      const [header, ...messages] = records;
      fs.writeFileSync(f, JSON.stringify({ ...header, messages }, null, 2));
    } else fs.appendFileSync(f, records.map((e) => JSON.stringify(e) + "\n").join(""));
    return f;
  };

  /** ~/.gemini/<product>/brain/<conversation>/.system_generated/logs/transcript.jsonl */
  p.writeAntigravity = (id, steps, { product = "antigravity-cli" } = {}) => {
    const f = path.join(p.home, ".gemini", product, "brain", id, ".system_generated", "logs", "transcript.jsonl");
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.appendFileSync(f, steps.map((e) => JSON.stringify(e) + "\n").join(""));
    return f;
  };

  /** ~/.codex/sessions/YYYY/MM/DD/rollout-<stamp>-<thread id>.jsonl */
  p.writeCodex = (id, records, { day = "2026/11/15", stamp = "2026-11-15T12-00-00" } = {}) => {
    const f = path.join(p.home, ".codex", "sessions", ...day.split("/"), `rollout-${stamp}-${id}.jsonl`);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.appendFileSync(f, records.map((e) => JSON.stringify(e) + "\n").join(""));
    return f;
  };

  /** A second run folder (.longrun/<slug>) with its own state, for parallel-run tests. */
  p.addRun = (slug, { status = "IN_PROGRESS", started = T0, done = "- [ ] D1 (R1) — x | verify: true | attempts: 0\n" } = {}) => {
    const d = path.join(p.state, slug);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, "STATE.md"), STATE({ phase: "execution", status, started: local(started),
      budget_time: "none", budget_tokens: "none", budget_since: "" }).replace("run: fixture", `run: ${slug}`));
    fs.writeFileSync(path.join(d, "LOG.md"), "# Log\n");
    fs.writeFileSync(path.join(d, "DONE.md"), `# Done criteria\n\n${done}`);
    return d;
  };

  p.read = (rel) => fs.readFileSync(path.join(p.root, rel), "utf8");
  p.write = (rel, text) => {
    const f = path.join(p.root, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, text);
  };
  p.exists = (rel) => fs.existsSync(path.join(p.root, rel));

  /** Run a script (bash for .sh, node for .mjs) from the project root, without agent variables. */
  p.run = (script, args = [], { env = {}, input } = {}) => {
    const e = Object.fromEntries(Object.entries(process.env).filter(([k]) => !AGENT_KEYS.includes(k)));
    Object.assign(e, env);
    const bin = script.endsWith(".sh") ? "bash" : process.execPath;
    return spawnSync(bin, [path.join(SCRIPTS, script), ...args], { cwd: p.root, env: e, input, encoding: "utf8", timeout: 30_000 });
  };
  return p;
}
