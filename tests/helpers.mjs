/** Fixtures for the script tests: a temporary project with a state dir and fake Claude Code transcripts. */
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

const STATE = ({ phase, status, started, budget_time, budget_tokens, budget_since }) => `# State

run: fixture
phase: ${phase}
status: ${status}
mode: lean
verification_round: 0
max_rounds: 5
gate: approved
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

const ENV_KEYS = ["HOME", "USERPROFILE", "CLAUDE_CONFIG_DIR", "CLAUDE_CODE_SESSION_ID", "CLAUDE_PROJECT_DIR", "LONGRUN_DIR"];
const AGENT_KEYS = ["CLAUDECODE", "CLAUDE_CODE_SESSION_ID", "CLAUDE_PROJECT_DIR", "GEMINI_CLI", "LONGRUN_ENV"];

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
  for (const k of ["CLAUDE_CODE_SESSION_ID", "CLAUDE_PROJECT_DIR", "LONGRUN_DIR"]) delete process.env[k];
  fs.writeFileSync(path.join(p.state, "LOG.md"), "# Log\n");
  fs.writeFileSync(path.join(p.state, "DONE.md"), "# Done criteria\n\n- [ ] D1 (R1) — x | verify: true | attempts: 0\n");

  p.cleanup = () => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  };

  p.writeState = ({ phase = "execution", status = "IN_PROGRESS", started = T0, budget_time = "none",
    budget_tokens = "none", budget_since = "" } = {}) =>
    fs.writeFileSync(path.join(p.state, "STATE.md"),
      STATE({ phase, status, started: local(started), budget_time, budget_tokens, budget_since }));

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

  p.register = (...sids) =>
    fs.writeFileSync(path.join(p.state, "usage.json"), JSON.stringify({ sessions: sids.map((id) => ({ id })), phases: [] }));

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
