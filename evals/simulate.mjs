#!/usr/bin/env node
/**
 * Simulated runs: a scripted agent drives the skill's real scripts and hooks end to end in a few seconds,
 * with no model — to see what the skill answers at every step of a run without waiting an hour for one.
 *
 *   node evals/simulate.mjs [scenario …] [--agent all|claude|antigravity|codex|gemini] [--verbose] [--keep] [--json]
 *   node evals/simulate.mjs --list
 *
 * For each scenario and agent it builds a throwaway git project (its own HOME, so no real transcript or
 * config is touched), creates a run with new-run.sh, attaches a main session of that agent, and then acts
 * the run out: `plan.mjs` draft/start/done, file writes passed through `edit-guard.mjs` in the agent's own
 * PreToolUse payload, subagents and verifiers written as that agent's real transcript files (Claude Code
 * subagents/, Antigravity child conversations, Codex spawned threads, Gemini CLI child chats), `verify.mjs`,
 * `verification.mjs scope|record`, `report.mjs`, and the stop hook in the agent's Stop payload. Every step
 * states what the skill must answer; a scenario passes when all of them hold. The "bad" scenarios replay
 * what real runs did wrong (the main session doing the parallel work itself, a self-check at the end, …).
 *
 * Exit 0 = every scenario held on every agent. `--keep` leaves the sandboxes (paths printed) to inspect.
 * tests/simulate.test.mjs runs all of them as part of `node --test tests/*.test.mjs`.
 */
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPTS = process.env.SIM_SCRIPTS || path.join(HERE, "..", "scripts"); // SIM_SCRIPTS: another checkout (to compare versions)
const AGENT_VARS = /^(CLAUDE|ANTIGRAVITY_|GEMINI_|CODEX_|LONGRUN_)/;
export const AGENTS = ["claude", "antigravity", "codex", "gemini"];

// ---------- the agent's own files and hook payloads ----------

const iso = (ms) => new Date(ms).toISOString();
const isoSec = (ms) => iso(ms).replace(/\.\d{3}Z$/, "Z");
const append = (f, recs) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.appendFileSync(f, recs.map((r) => JSON.stringify(r) + "\n").join(""));
};

/** One adapter per agent: where its transcripts live, how a subagent shows up, what its hooks receive. */
const ADAPTERS = {
  claude: (sb) => {
    const proj = path.join(sb.claude, "projects", sb.root.replace(/[^A-Za-z0-9]/g, "-"));
    const main = { id: crypto.randomUUID(), file: null };
    main.file = path.join(proj, `${main.id}.jsonl`);
    let n = 0;
    const turn = (f, ms) => append(f, [
      { type: "user", timestamp: iso(ms), message: { role: "user", content: "x" } },
      { type: "assistant", timestamp: iso(ms + 500), message: { id: `m${++n}`, model: "sonnet", role: "assistant",
        usage: { input_tokens: 10, output_tokens: 50, cache_creation_input_tokens: 100, cache_read_input_tokens: 500 } } },
    ]);
    return {
      env: "claude-code", main, shell: { CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: main.id },
      tick: (ms) => turn(main.file, ms),
      spawn: (description, ms) => {
        const id = crypto.randomBytes(8).toString("hex");
        const f = path.join(proj, main.id, "subagents", `agent-${id}.jsonl`);
        fs.mkdirSync(path.dirname(f), { recursive: true });
        fs.writeFileSync(f.replace(/\.jsonl$/, ".meta.json"), JSON.stringify({ agentType: "general-purpose", description }));
        turn(f, ms);
        return { id, description };
      },
      write: (who, abs) => ({ session_id: main.id, transcript_path: main.file, cwd: sb.root, hook_event_name: "PreToolUse",
        tool_name: "Write", tool_input: { file_path: abs, content: "x" }, ...(who ? { agent_id: who.id } : {}) }),
      stop: () => ({ session_id: main.id, transcript_path: main.file, cwd: sb.root, hook_event_name: "Stop", stop_hook_active: false }),
    };
  },
  antigravity: (sb) => {
    const brain = path.join(sb.home, ".gemini", "antigravity", "brain");
    const fileOf = (id) => path.join(brain, id, ".system_generated", "logs", "transcript.jsonl");
    const main = { id: crypto.randomUUID() };
    main.file = fileOf(main.id);
    const steps = new Map();
    const turn = (id, ms) => {
      const k = steps.get(id) || 0;
      steps.set(id, k + 2);
      append(fileOf(id), [
        { step_index: k, source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", created_at: isoSec(ms), content: "x" },
        { step_index: k + 1, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: isoSec(ms + 1000), model: "gemini-3.8-flash",
          input_tokens: 200, cache_read_tokens: 2000, output_tokens: 60 },
      ]);
    };
    return {
      env: "antigravity", main, shell: { ANTIGRAVITY_CONVERSATION_ID: main.id },
      tick: (ms) => turn(main.id, ms),
      spawn: (role, ms) => {
        const id = crypto.randomUUID();
        const dir = path.join(brain, main.id, ".system_generated", "subagents");
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({ conversationId: id, subagentDescriptor: { typeName: "self", role } }));
        turn(id, ms);
        return { id, description: role };
      },
      write: (who, abs) => ({ conversationId: who ? who.id : main.id, workspacePaths: [sb.root], cwd: sb.root, hookEventName: "PreToolUse",
        transcriptPath: who ? fileOf(who.id) : main.file, toolCall: { id: "call_1", name: "write_file", args: { Path: abs, Content: "x" } } }),
      stop: () => ({ conversationId: main.id, workspacePaths: [sb.root], cwd: sb.root, hookEventName: "Stop", transcriptPath: main.file,
        terminationReason: "NO_TOOL_CALL", fullyIdle: true }),
    };
  },
  codex: (sb) => {
    const day = new Date();
    const dir = path.join(sb.home, ".codex", "sessions", String(day.getFullYear()), String(day.getMonth() + 1).padStart(2, "0"), String(day.getDate()).padStart(2, "0"));
    const fileOf = (id, ms) => path.join(dir, `rollout-${iso(ms).slice(0, 19).replace(/:/g, "-")}-${id}.jsonl`);
    const files = new Map();
    const totals = new Map();
    const thread = (id, ms, parent = null) => {
      const f = fileOf(id, ms);
      files.set(id, f);
      append(f, [{ timestamp: iso(ms), type: "session_meta", payload: { id, timestamp: iso(ms), cwd: sb.root, originator: "codex_cli_rs", cli_version: "0.162.0",
        source: parent ? { subagent: { thread_spawn: { parent_thread_id: parent, depth: 1 } } } : "cli" } }]);
      return f;
    };
    const turn = (id, ms) => {
      const t = (totals.get(id) || 0) + 300;
      totals.set(id, t);
      append(files.get(id), [
        { timestamp: iso(ms), type: "turn_context", payload: { cwd: sb.root, model: "gpt-5.5-codex" } },
        { timestamp: iso(ms), type: "event_msg", payload: { type: "user_message", message: "x" } },
        { timestamp: iso(ms + 500), type: "event_msg", payload: { type: "token_count", rate_limits: {}, info: { model_context_window: 272000,
          total_token_usage: { input_tokens: t, cached_input_tokens: 0, output_tokens: 30, reasoning_output_tokens: 0, total_tokens: t + 30 },
          last_token_usage: { input_tokens: 0, cached_input_tokens: 0, output_tokens: 0, reasoning_output_tokens: 0, total_tokens: 0 } } } },
      ]);
    };
    const main = { id: crypto.randomUUID() };
    main.file = thread(main.id, Date.now() - 60_000);
    return {
      env: "codex", main, shell: { CODEX_THREAD_ID: main.id },
      tick: (ms) => turn(main.id, ms),
      spawn: (description, ms) => { // a spawned thread carries no description: Codex subagents are matched by time
        const id = crypto.randomUUID();
        thread(id, ms, main.id);
        turn(id, ms);
        return { id, description };
      },
      write: (who, abs) => ({ session_id: who ? who.id : main.id, turn_id: "turn-1", cwd: sb.root, hook_event_name: "PreToolUse",
        transcript_path: who ? files.get(who.id) : main.file, tool_name: "apply_patch",
        tool_input: { command: `*** Begin Patch\n*** Add File: ${path.relative(sb.root, abs)}\n+x\n*** End Patch\n` } }),
      stop: () => ({ session_id: main.id, turn_id: "turn-1", cwd: sb.root, hook_event_name: "Stop", transcript_path: main.file, model: "gpt-5.5-codex" }),
    };
  },
  gemini: (sb) => {
    const chats = path.join(sb.home, ".gemini", "tmp", "sim", "chats");
    const main = { id: crypto.randomUUID() };
    main.file = path.join(chats, `session-${iso(Date.now()).slice(0, 16).replace(/:/g, "-")}-${main.id.slice(0, 8)}.jsonl`);
    let n = 0;
    const header = (id, extra = {}) => ({ sessionId: id, projectHash: "h", startTime: iso(Date.now()), lastUpdated: iso(Date.now()), kind: "main", ...extra });
    append(main.file, [header(main.id)]);
    const turn = (f, ms) => append(f, [
      { id: `u${++n}`, timestamp: iso(ms), type: "user", content: "x" },
      { id: `g${n}`, timestamp: iso(ms + 500), type: "gemini", content: "y", model: "gemini-3.8-flash",
        tokens: { input: 1000, output: 50, cached: 400, thoughts: 30, tool: 20, total: 1100 } },
    ]);
    return {
      env: "gemini-cli", main, noGuard: true, shell: { GEMINI_CLI: "1" }, // Gemini CLI has no PreToolUse guard: only plan.mjs and the stop hook hold the line
      tick: (ms) => turn(main.file, ms),
      spawn: (summary, ms) => {
        const id = crypto.randomUUID();
        const f = path.join(chats, main.id, `${id}.jsonl`);
        append(f, [header(id, { kind: "subagent", summary })]);
        turn(f, ms);
        return { id, description: summary };
      },
      write: () => null,
      stop: () => ({ session_id: main.id, transcript_path: main.file, cwd: sb.root, hook_event_name: "AfterAgent" }),
    };
  },
};

// ---------- the sandbox ----------

const CONTRACT = {
  "REQUEST.md": "# Original request\n<received 2026-11-28 10:00>\n\nA `calc` package: shared number checks, then `soma`, `media` and `maximo`, each in its own module with its own test.\n",
  "SPEC.md": "# calc\n\n## Requirements\n- R1 — shared number checks\n- R2 — soma(a, b)\n- R3 — media(lista), ValueError on an empty list\n- R4 — maximo(lista)\n",
  "DONE.md": [
    "# Done criteria", "", "## Task-specific",
    "- [ ] D1 (R1) — shared number checks | verify: `node -e 0` | files: calc/shared/** | attempts: 0",
    "- [ ] D2 (R2) — soma | verify: `node -e 0` | after: D1 | files: calc/soma/** | attempts: 0",
    "- [ ] D3 (R3) — media | verify: `node -e 0` | after: D1 | files: calc/media/** | attempts: 0",
    "- [ ] D4 (R4) — maximo | verify: `node -e 0` | after: D1 | files: calc/maximo/** | attempts: 0", "",
  ].join("\n"),
};
const FILE_OF = { "T1.1": "calc/shared/check.js", "T2.1": "calc/soma/index.js", "T2.2": "calc/media/index.js", "T2.3": "calc/maximo/index.js" };

class Sim {
  constructor(agent, { verbose = false } = {}) {
    this.agent = agent;
    this.verbose = verbose;
    this.steps = [];
    this.tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `slr-sim-${agent}-`)));
    this.home = path.join(this.tmp, "home");
    this.claude = path.join(this.tmp, "claude");
    this.root = path.join(this.tmp, "proj");
    for (const d of [this.home, this.claude, this.root]) fs.mkdirSync(d, { recursive: true });
    this.env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !AGENT_VARS.test(k)));
    Object.assign(this.env, { HOME: this.home, USERPROFILE: this.home, CLAUDE_CONFIG_DIR: this.claude });
    this.clock = Date.now();
    this.a = ADAPTERS[agent](this);
  }

  /** Wall-clock time that always moves forward (transcripts are read in order). */
  now(step = 5) { // never ahead of the real clock: the scripts stamp their own records with it
    this.clock = Math.max(this.clock + step, Date.now());
    return this.clock;
  }

  sh(cmd, args, { input, env = {} } = {}) {
    const r = spawnSync(cmd, args, { cwd: this.root, env: { ...this.env, ...env }, input, encoding: "utf8", timeout: 60_000 });
    return { status: r.status, stdout: r.stdout || "", stderr: r.stderr || "", out: `${r.stdout || ""}${r.stderr || ""}` };
  }

  run(script, ...args) {
    this.a.tick(this.now());
    const bin = script.endsWith(".sh") ? "bash" : process.execPath;
    return this.sh(bin, [path.join(SCRIPTS, script), ...args]);
  }

  /** A script run from the agent's own shell (the variables that tell env.mjs which agent this is). */
  runAsAgent(script, ...args) {
    this.a.tick(this.now());
    const bin = script.endsWith(".sh") ? "bash" : process.execPath;
    return this.sh(bin, [path.join(SCRIPTS, script), ...args], { env: this.a.shell });
  }

  get state() { return path.join(this.root, ".longrun", "sim"); }
  read(rel) { const f = path.join(this.state, rel); return fs.existsSync(f) ? fs.readFileSync(f, "utf8") : ""; }
  setState(key, value) {
    const f = path.join(this.state, "STATE.md");
    fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace(new RegExp(`^(${key}:\\s*)[^#\\n]*?(\\s*(?:#.*)?)$`, "m"), `$1${value}$2`));
  }

  /** One expectation: `fn` returns {ok, got}. */
  check(label, fn) {
    let r;
    try {
      r = fn();
    } catch (e) {
      r = { ok: false, got: `threw: ${e.message}` };
    }
    this.steps.push({ label, ok: !!r.ok, got: String(r.got ?? "").trim().split("\n").slice(0, 6).join("\n") });
    return r;
  }

  expectExit(label, res, code, re = null) {
    return this.check(label, () => ({ ok: res.status === code && (!re || re.test(res.out)), got: `exit ${res.status} — ${res.out.trim().slice(0, 400)}` }));
  }

  // --- the moves an agent makes ---

  setup({ gate = "approved" } = {}) {
    const git = (...a) => this.sh("git", ["-c", "user.email=sim@local", "-c", "user.name=sim", ...a]);
    git("init", "-q");
    fs.writeFileSync(path.join(this.root, "README.md"), "# calc\n");
    git("add", "-A");
    git("commit", "-q", "-m", "init");
    const nr = this.run("new-run.sh", "sim", "--lean");
    this.check("new-run.sh creates the run", () => ({ ok: nr.status === 0 && fs.existsSync(path.join(this.state, "STATE.md")), got: nr.out }));
    for (const [n, t] of Object.entries(CONTRACT)) fs.writeFileSync(path.join(this.state, n), t);
    const at = this.run("session.mjs", "attach", this.state, "--session", `${this.provider}:${this.a.main.id}`);
    this.check(`the ${this.agent} main session is attached`, () => ({ ok: at.status === 0, got: at.out }));
    if (gate) this.setState("gate", gate);
    this.setState("phase", "plan");
  }

  get provider() { return { claude: "claude", antigravity: "antigravity", codex: "codex", gemini: "gemini" }[this.agent]; }

  /** A write through the agent's PreToolUse guard; the file is written when the guard lets it through. */
  write(who, rel, expect) {
    const abs = path.join(this.root, rel);
    const payload = this.a.write(who, abs);
    const label = `${who ? "a subagent" : "the main session"} writes ${rel} → ${expect}`;
    if (!payload) { // no guard in this agent: the write simply happens
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, "x\n");
      return this.check(`${label} (no edit guard in ${this.agent}: not checked)`, () => ({ ok: true, got: "written" }));
    }
    const r = this.sh(process.execPath, [path.join(SCRIPTS, "edit-guard.mjs"), "--env", this.a.env], { input: JSON.stringify(payload) });
    const denied = /deny/.test(r.stdout);
    if (!denied) {
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, "x\n");
    }
    return this.check(label, () => ({ ok: (expect === "denied") === denied, got: denied ? r.stdout.slice(0, 300) : "allowed" }));
  }

  spawn(description) {
    return this.a.spawn(description, this.now());
  }

  /** The stop hook at the end of a turn: "end" = lets it end, "hold" = keeps it going. */
  stop(expect, re = null) {
    const r = this.sh(process.execPath, [path.join(SCRIPTS, "stop-hook.mjs"), "--env", this.a.env], { input: JSON.stringify(this.a.stop()) });
    let reason = "";
    try {
      reason = r.stdout.trim() ? JSON.parse(r.stdout).reason || "" : "";
    } catch {
      reason = r.stdout;
    }
    const held = !!reason;
    return this.check(`stop hook ${expect === "hold" ? "holds the run" : "lets it end"}${re ? ` (${re.source.slice(0, 50)})` : ""}`,
      () => ({ ok: (expect === "hold") === held && (!re || re.test(reason)), got: held ? reason.slice(0, 500) : `ended (${r.stdout.trim() || "no output"})` }));
  }

  answerFile(ids = ["D1", "D2", "D3", "D4"]) {
    const f = path.join(this.tmp, `answer-${this.steps.length}.md`);
    fs.writeFileSync(f, ids.map((id) => `- ${id}: PASSED — re-ran it`).join("\n") + "\n\n## Final verdict\nAPPROVED\n");
    return f;
  }

  // --- the common stretches ---

  /** Stage 1 in the main session, stage 2 by three subagents named after their steps. */
  buildWithSubagents() {
    this.expectExit("plan.mjs draft: 2 stages, one parallel", this.run("plan.mjs", this.state, "draft", "--parallel", "3"), 0, /1 parallel/);
    this.detailPlan();
    this.expectExit("start T1.1", this.run("plan.mjs", this.state, "start", "T1.1"), 0);
    this.write(null, FILE_OF["T1.1"], "allowed");
    this.expectExit("done T1.1", this.run("plan.mjs", this.state, "done", "T1.1", "--summary", "shared number checks with tests"), 0);
    const st = this.run("plan.mjs", this.state, "start", "T2.1", "T2.2", "T2.3");
    this.check("start T2.1 T2.2 T2.3 prints three briefs named after their steps", () => ({ ok: st.status === 0 && (st.stdout.match(/----- brief T2\.\d/g) || []).length === 3 && /name it "T2\.1/.test(st.stdout), got: st.out.slice(0, 300) }));
    // the spawn line the skill asks for (SKILL.md "Models and load"), with the model each simulated agent runs on
    const model = { claude: "sonnet", antigravity: "inherit", gemini: "flash", codex: "inherit" }[this.agent] || "inherit";
    this.run("log.mjs", this.state, ["T2.1", "T2.2", "T2.3"].map((id) => `spawn (implement → ${model}): ${id}`).join(" · "));
    for (const id of ["T2.1", "T2.2", "T2.3"]) {
      const sub = this.spawn(`${id} ${FILE_OF[id].split("/")[1]}`);
      this.write(sub, FILE_OF[id], "allowed");
    }
    for (const id of ["T2.1", "T2.2", "T2.3"]) {
      this.expectExit(`done ${id}: confirmed from the ${this.agent} transcripts`, this.run("plan.mjs", this.state, "done", id, "--summary", `${FILE_OF[id]} with its tests`), 0);
    }
    this.check("LOG.md: the three steps are confirmed subagents", () => {
      const n = (this.read("LOG.md").match(new RegExp(`by: subagent · confirmed: ${this.provider}`, "g")) || []).length;
      return { ok: n === 3, got: `${n} confirmed` };
    });
    this.expectExit("verify.mjs passes every criterion", this.run("verify.mjs", this.state), 0);
  }

  /** What the agent does after `draft`: names how each step is done (no <fill…> left). */
  detailPlan() {
    const f = path.join(this.state, "PLAN.md");
    fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace(/<fill[^>]*>/g, "test first, then the module"));
  }

  /** What the agent does once the round approved: every criterion [x] with its evidence. */
  markPassed() {
    const f = path.join(this.state, "DONE.md");
    fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace(/^(\s*-\s*)\[[ !]\](\s*D\d+)/gm, "$1[x]$2"));
  }

  finishReport() {
    this.run("report.mjs", this.state, "--force");
    const f = path.join(this.state, "REPORT.md");
    fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace(/<fill[^>]*>/g, "node -e 0"));
    this.setState("status", "DONE");
    this.setState("phase", "report");
  }

  audit() {
    const r = this.run("audit.mjs", this.state, "--json");
    try {
      return JSON.parse(r.stdout);
    } catch {
      return { checks: {}, hold: [r.out] };
    }
  }

  cleanup() { fs.rmSync(this.tmp, { recursive: true, force: true }); }
}

// ---------- scenarios ----------

export const SCENARIOS = {
  "happy-path": {
    title: "parallel steps by named subagents, an independent verifier, DONE accepted",
    run(s) {
      s.setup();
      s.buildWithSubagents();
      s.expectExit("verification.mjs scope opens round 1", s.run("verification.mjs", "scope", s.state), 0, /round 1/);
      s.spawn("verifier — round 1");
      const rec = s.run("verification.mjs", "record", s.state, "--file", s.answerFile());
      s.expectExit("record: round 1 by the verifier subagent", rec, 0, /APPROVED/);
      s.check("rounds.jsonl: the round names its subagent", () => {
        const r = JSON.parse(s.read("verification/rounds.jsonl").trim().split("\n").at(-1));
        return { ok: r.subagent?.provider === s.provider, got: JSON.stringify(r.subagent) };
      });
      s.markPassed();
      s.finishReport();
      s.stop("end");
      const a = s.audit();
      s.check("audit: every check passes", () => ({ ok: Object.values(a.checks).every(Boolean), got: JSON.stringify(a.checks) + " " + a.hold.join("; ") }));
    },
  },

  "main-does-the-parallel-work": {
    title: "the main session writes a parallel step's files and closes it without a subagent (first Antigravity run)",
    run(s) {
      s.setup();
      s.expectExit("plan.mjs draft", s.run("plan.mjs", s.state, "draft", "--parallel", "3"), 0);
      s.run("plan.mjs", s.state, "start", "T1.1");
      s.write(null, FILE_OF["T1.1"], "allowed");
      s.run("plan.mjs", s.state, "done", "T1.1", "--summary", "shared number checks with tests");
      s.expectExit("start T2.1 T2.2 T2.3", s.run("plan.mjs", s.state, "start", "T2.1", "T2.2", "T2.3"), 0);
      s.write(null, FILE_OF["T2.1"], "denied");
      s.expectExit("done T2.1 with no subagent behind it is refused", s.run("plan.mjs", s.state, "done", "T2.1", "--summary", "soma with its tests"), 3, /no subagent ran for it/);
      s.expectExit("--by main with a weak reason is refused", s.run("plan.mjs", s.state, "start", "T2.1", "--by", "main", "--deviation", "faster this way"), 3, /not a reason/);
      const a = s.audit();
      s.check("audit: T2.1 is not done and nothing is claimed as confirmed", () => ({ ok: a.steps.find((t) => t.id === "T2.1").status !== "done", got: JSON.stringify(a.steps.find((t) => t.id === "T2.1")) }));
    },
  },

  "self-check-at-the-end": {
    title: "subagents did the steps, then the main session approves its own work (second Antigravity run)",
    run(s) {
      s.setup();
      s.buildWithSubagents();
      s.expectExit("record --by self-check is refused: a verifier can be started", s.run("verification.mjs", "record", s.state, "--file", s.answerFile(), "--by", "self-check"), 3, /can start subagents/);
      s.expectExit("…and with a weak deviation", s.run("verification.mjs", "record", s.state, "--file", s.answerFile(), "--by", "self-check", "--deviation", "it is quicker"), 3, /not a reason/);
      s.markPassed();
      s.finishReport();
      s.stop("hold", /no independent verification round/);
      s.setState("status", "IN_PROGRESS");
      s.expectExit("record --by self-check with a real reason", s.run("verification.mjs", "record", s.state, "--file", s.answerFile(), "--by", "self-check",
        "--deviation", "spawning denied by the user's permission settings"), 0);
      s.finishReport();
      s.check("REPORT.md calls it a self-check, never a verifier", () => {
        const r = s.read("REPORT.md");
        return { ok: /self-check: PASSED/.test(r) && !/verifier: PASSED/.test(r), got: (r.match(/(self-check|verifier): PASSED[^|]*/) || [""])[0] };
      });
      s.stop("end");
    },
  },

  "verifier-claimed-without-subagent": {
    title: "a round recorded as the independent verifier, but no verifier subagent ever ran",
    run(s) {
      s.setup();
      s.buildWithSubagents();
      s.run("verification.mjs", "scope", s.state);
      s.expectExit("record (by verifier) is refused: no subagent ran for the round", s.run("verification.mjs", "record", s.state, "--file", s.answerFile()), 3, /no subagent ran for round 1/);
    },
  },

  "deviation-on-a-step-that-runs-alone": {
    title: "a --deviation on a sequential step, and a log line that only mentions the word (the Claude Code parallel-smoke run ended PARTIAL)",
    run(s) {
      s.setup();
      for (const [n, t] of Object.entries(CONTRACT)) if (n === "DONE.md") fs.writeFileSync(path.join(s.state, n), t + "- [ ] D5 (R1) — the modules import nothing from each other | verify: `node -e 0` | attempts: 0\n");
      s.buildWithSubagents();
      const st = s.run("plan.mjs", s.state, "start", "T1.2", "--deviation", "trivial grep check, no code");
      s.expectExit("start T1.2 (runs alone) with --deviation: accepted, nothing logged", st, 0, /needs no deviation/);
      s.check("LOG.md has no deviation for T1.2", () => ({ ok: !/deviation: stage \d+ — T1\.2/.test(s.read("LOG.md")), got: "" }));
      s.expectExit("done T1.2", s.run("plan.mjs", s.state, "done", "T1.2", "--summary", "grep shows no cross imports"), 0);
      fs.appendFileSync(path.join(s.state, "LOG.md"), "\n## 2026-11-28 13:23 — status note: the stop hook rejected a weak deviation earlier; all delivered\n");
      s.run("verification.mjs", "scope", s.state);
      s.spawn("verifier — round 1");
      s.expectExit("record: round 1 by the verifier", s.run("verification.mjs", "record", s.state, "--file", s.answerFile(["D1", "D2", "D3", "D4", "D5"])), 0);
      s.markPassed();
      s.finishReport();
      s.stop("end");
    },
  },

  "repeated-commands": {
    title: "the agent repeats start and done (duplicated LOG entries in the second Antigravity run)",
    run(s) {
      s.setup();
      s.run("plan.mjs", s.state, "draft", "--parallel", "3");
      s.run("plan.mjs", s.state, "start", "T1.1");
      s.expectExit("start T1.1 again: nothing logged", s.run("plan.mjs", s.state, "start", "T1.1"), 0, /already started/);
      s.write(null, FILE_OF["T1.1"], "allowed");
      s.run("plan.mjs", s.state, "done", "T1.1", "--summary", "shared number checks with tests");
      s.expectExit("done T1.1 again: nothing recorded", s.run("plan.mjs", s.state, "done", "T1.1", "--summary", "shared number checks with tests"), 0, /already done/);
      s.check("LOG.md has one start and one done for T1.1", () => {
        const log = s.read("LOG.md");
        const n = [(log.match(/step started: T1\.1\b/g) || []).length, (log.match(/step done: T1\.1\b/g) || []).length];
        return { ok: n[0] === 1 && n[1] === 1, got: `started ×${n[0]}, done ×${n[1]}` };
      });
      s.check("audit: no repeated log entries", () => ({ ok: s.audit().checks.no_repeated_log_entries === true, got: "" }));
    },
  },

  "hooks-from-an-older-version": {
    title: "the project has the stop hook but not the edit guard (the hooks.json of the first Antigravity run)",
    run(s) {
      s.setup();
      const inst = s.runAsAgent("install-hook.sh", "--env", s.a.env);
      s.check("install-hook.sh installs the hooks", () => ({ ok: inst.status === 0, got: inst.out }));
      // what an older install-hook.sh left behind: the same file without the PreToolUse entry
      const files = [".claude/settings.local.json", ".agents/hooks.json", ".codex/hooks.json", ".gemini/settings.json"].map((f) => path.join(s.root, f)).filter((f) => fs.existsSync(f));
      const strip = (o) => (Array.isArray(o) ? o.map(strip) : o && typeof o === "object"
        ? Object.fromEntries(Object.entries(o).filter(([k]) => k !== "PreToolUse").map(([k, v]) => [k, strip(v)])) : o);
      for (const f of files) fs.writeFileSync(f, JSON.stringify(strip(JSON.parse(fs.readFileSync(f, "utf8"))), null, 2));
      const guarded = s.agent !== "gemini";
      const env1 = s.runAsAgent("env.mjs");
      s.check(guarded ? "env.mjs warns that the edit guard is missing" : "env.mjs: no edit guard to miss in Gemini CLI",
        () => ({ ok: /edit guard \(PreToolUse\) is NOT installed/.test(env1.stdout) === guarded, got: env1.stdout.split("\n").filter((l) => /continuity|WARNING/.test(l)).join("\n") }));
      const chk = s.runAsAgent("usage.mjs", s.state, "--check");
      s.check(guarded ? "usage.mjs --check repeats the warning during the run" : "usage.mjs --check: no warning",
        () => ({ ok: /WARNING: the edit guard/.test(chk.stdout) === guarded, got: chk.stdout.split("\n").filter((l) => /WARNING/.test(l)).join("\n") || chk.stdout.slice(0, 200) }));
      s.runAsAgent("install-hook.sh", "--env", s.a.env);
      const env2 = s.runAsAgent("env.mjs");
      s.check("after install-hook.sh again: no warning", () => ({ ok: !/NOT installed/.test(env2.stdout), got: env2.stdout.split("\n").filter((l) => /continuity|WARNING/.test(l)).join("\n") }));
    },
  },

  "seal-before-gate": {
    title: "the contract is sealed by hand before the user approved it (lock left at gate: pending)",
    run(s) {
      s.setup({ gate: null });
      s.expectExit("guard.mjs seal with gate: pending is refused", s.run("guard.mjs", "seal", s.state), 3, /sealed once the user approves it/);
      s.setState("gate", "approved");
      s.run("usage.mjs", s.state, "--check");
      s.check("the gate seals it on its own, recording gate: approved", () => {
        const lock = JSON.parse(s.read("contract.lock.json") || "{}");
        return { ok: lock.gate === "approved", got: JSON.stringify({ gate: lock.gate, sealed_at: lock.sealed_at }) };
      });
    },
  },
};

// ---------- running ----------

export function runScenario(name, agent, opts = {}) {
  const sc = SCENARIOS[name];
  const s = new Sim(agent, opts);
  const t0 = Date.now();
  try {
    sc.run(s);
  } catch (e) {
    s.steps.push({ label: "scenario crashed", ok: false, got: e.stack || String(e) });
  }
  const res = { scenario: name, agent, ok: s.steps.every((x) => x.ok), ms: Date.now() - t0, steps: s.steps, ...(opts.keep ? { dir: s.tmp } : {}) };
  if (!opts.keep) s.cleanup();
  return res;
}

function print(results, verbose) {
  const names = [...new Set(results.map((r) => r.scenario))];
  const agents = [...new Set(results.map((r) => r.agent))];
  const w = Math.max(...names.map((n) => n.length));
  console.log(`${"scenario".padEnd(w)}  ${agents.map((a) => a.padEnd(11)).join(" ")}`);
  for (const n of names) {
    const cells = agents.map((a) => {
      const r = results.find((x) => x.scenario === n && x.agent === a);
      return (r ? `${r.ok ? "✓" : "✗"} ${(r.ms / 1000).toFixed(1)}s` : "—").padEnd(11);
    });
    console.log(`${n.padEnd(w)}  ${cells.join(" ")}`);
  }
  for (const r of results) {
    if (r.ok && !verbose) continue;
    console.log(`\n── ${r.scenario} · ${r.agent}${r.dir ? ` · ${r.dir}` : ""}: ${SCENARIOS[r.scenario].title}`);
    for (const st of r.steps) {
      if (!verbose && st.ok) continue;
      console.log(`  ${st.ok ? "✓" : "✗"} ${st.label}`);
      if (st.got && (!st.ok || verbose)) console.log(st.got.split("\n").map((l) => `      ${l}`).join("\n"));
    }
  }
}

async function main(argv) {
  if (argv.includes("--list")) {
    for (const [n, sc] of Object.entries(SCENARIOS)) console.log(`${n.padEnd(36)} ${sc.title}`);
    return 0;
  }
  const opt = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
  const agentArg = opt("--agent") || "all";
  const agents = agentArg === "all" ? AGENTS : agentArg.split(",");
  const bad = agents.filter((a) => !AGENTS.includes(a));
  if (bad.length) {
    console.error(`simulate.mjs: unknown agent ${bad.join(", ")} (${AGENTS.join(" | ")})`);
    return 2;
  }
  const flags = new Set(["--verbose", "--keep", "--json"]);
  const names = argv.filter((x, i) => !x.startsWith("--") && argv[i - 1] !== "--agent");
  const unknown = names.filter((n) => !SCENARIOS[n]);
  if (unknown.length) {
    console.error(`simulate.mjs: unknown scenario ${unknown.join(", ")} — see --list`);
    return 2;
  }
  const chosen = names.length ? names : Object.keys(SCENARIOS);
  const opts = { verbose: argv.includes("--verbose"), keep: argv.includes("--keep") };
  let results;
  if (agents.length === 1) results = chosen.map((n) => runScenario(n, agents[0], opts));
  else { // one process per agent, side by side
    const pass = argv.filter((x) => flags.has(x) && x !== "--json");
    results = (await Promise.all(agents.map((a) => new Promise((resolve) => {
      const child = spawn(process.execPath, [fileURLToPath(import.meta.url), ...chosen, "--agent", a, "--json", ...pass], { stdio: ["ignore", "pipe", "inherit"] });
      let out = "";
      child.stdout.on("data", (b) => { out += b; });
      child.on("close", () => {
        try {
          resolve(JSON.parse(out));
        } catch {
          resolve([{ scenario: chosen[0], agent: a, ok: false, ms: 0, steps: [{ label: "simulator crashed", ok: false, got: out.slice(0, 500) }] }]);
        }
      });
    })))).flat();
  }
  if (argv.includes("--json")) console.log(JSON.stringify(results, null, 2));
  else print(results, opts.verbose);
  return results.every((r) => r.ok) ? 0 : 1;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2)).then((c) => { process.exitCode = c; });
