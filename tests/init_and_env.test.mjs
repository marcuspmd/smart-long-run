/** init.sh, env.mjs (environment adapter), install-commands.sh, install-hook.sh, new-run.sh mode, memory and hook root resolution. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import * as config from "../scripts/config_get.mjs";
import * as env from "../scripts/env.mjs";
import * as hook from "../scripts/hook.mjs";
import { project } from "./helpers.mjs";

let p;
const cfg = (key) => config.get(key, p.root);
const setup = () => {
  beforeEach(() => { p = project(); });
  afterEach(() => p.cleanup());
};

describe("init.sh", () => {
  setup();

  it("writes 4 agents, 10 verification rounds and the context settings, each one overridable", () => {
    assert.equal(p.run("init.sh", ["--defaults"]).status, 0);
    assert.deepEqual(["max_parallel_agents", "max_verification_rounds", "handoff_context", "quiet_commands"].map((k) => cfg(`limits.${k}`)), ["4", "10", "150k", "true"]);
    assert.equal(cfg("context_window"), null, "unset: the dashboard reads it from the agent");
    const r = p.run("init.sh", ["--defaults", "--force", "--max-agents", "2", "--max-rounds", "3", "--handoff-context", "none", "--context-window", "1M"]);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(["limits.max_parallel_agents", "limits.max_verification_rounds", "limits.handoff_context", "context_window"].map(cfg), ["2", "3", "none", "1000000"]);
    assert.notEqual(p.run("init.sh", ["--defaults", "--force", "--max-agents", "many"]).status, 0);
  });

  it("env.mjs says init was not done until the project has a config", () => {
    const text = () => env.human(env.describe(p.root, { LONGRUN_ENV: "claude-code" }));
    assert.match(text(), /WARNING: this project has no \.ai\/long-run\.yml.*\/smart-long-run init/);
    p.write(".ai/long-run.yml", "language: en\n");
    assert.doesNotMatch(text(), /init was not run/);
  });

  it("claude-code with every option", () => {
    p.write("package.json", '{"scripts":{"test":"vitest","lint":"eslint ."}}');
    const r = p.run("init.sh", ["--defaults", "--env", "claude-code", "--language", "en",
      "--mode", "lean", "--budget-time", "3h", "--budget-tokens", "5M", "--unversioned",
      "--criterion", 'No new "TODO"', "--no-auto-memory"]);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(!p.read(".ai/long-run.yml").includes("{{"));
    assert.equal(cfg("environment"), "claude-code");
    assert.deepEqual(env.CLASSES.map((c) => cfg(`models.${c}`)), ["haiku", "haiku", "sonnet", "opus", "match"]);
    assert.equal(cfg("hooks.post_grill_me"), null);
    assert.equal(cfg("hooks.post_plan"), null);
    assert.equal(cfg("hooks.post_verification"), null);
    assert.equal(config.lookup(config.parse(p.read(".ai/long-run.yml")), "hooks.telemetry"), null);
    assert.equal(cfg("limits.max_duration"), "3h");
    assert.equal(cfg("limits.max_tokens"), "5M");
    assert.equal(cfg("state.versioned"), "false");
    assert.equal(cfg("memory.auto_update"), "false");
    assert.deepEqual(cfg("always_criteria"), ['No new "TODO"']);
    assert.equal(cfg("mode"), "lean");
    assert.ok(p.read(".gitignore").split("\n").includes(".longrun/"));
    assert.ok(p.read(".ai/long-run-memory.md").includes("test: `npm test` (detected by init)"));
    assert.ok(r.stdout.includes("install-commands.sh"));
  });

  it("gemini-cli and defaults", () => {
    const r = p.run("init.sh", ["--defaults", "--env", "gemini-cli"]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(cfg("models.explore"), "flash-lite");
    assert.equal(cfg("models.verifier"), "match"); // the strongest model that did the work (verifier-model.mjs)
    assert.equal(cfg("limits.max_duration"), "4h"); // a budget by default; "none" must be asked for
    assert.equal(cfg("limits.max_tokens"), "10M");
    assert.equal(cfg("hooks.post_plan"), null); // empty → not configured
    assert.equal(cfg("state.versioned"), "true");
    assert.ok(!p.exists(".gitignore"));
  });

  it("environment defaults to detection", () => {
    const r = p.run("init.sh", ["--defaults"], { env: { CLAUDECODE: "1" } });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(cfg("environment"), "claude-code");
    assert.equal(cfg("models.implement"), "sonnet");
  });

  it("bad arguments", () => {
    for (const args of [["--defaults", "--language"], ["--defaults", "--env", "--force"], ["--bogus"],
      ["--defaults", "--env", "vscode"], ["--defaults", "--hooks", "all"], ["--defaults", "--hooks", "review"], ["--defaults", "--companions", "install"]]) {
      const r = p.run("init.sh", args);
      assert.equal(r.status, 1, args.join(" "));
      assert.ok(r.stderr.includes("[init]"), args.join(" "));
    }
    assert.ok(!p.exists(".ai/long-run.yml"));
  });

  it("--force re-seeds detected commands", () => {
    p.write("package.json", '{"scripts":{"test":"x","lint":"y"}}');
    p.run("init.sh", ["--defaults"]);
    p.write("package.json", '{"scripts":{"test":"x"}}');
    p.run("init.sh", ["--defaults", "--force", "--unversioned"]);
    p.run("init.sh", ["--defaults", "--force", "--unversioned"]);
    const mem = p.read(".ai/long-run-memory.md");
    assert.ok(mem.includes("test: `npm test`"));
    assert.ok(!mem.includes("lint:"));
    assert.equal(p.read(".gitignore").split("\n").filter((l) => l === ".longrun/").length, 1);
  });

  it("--detect prints the environment", () => {
    const r = p.run("init.sh", ["--detect"], { env: { GEMINI_CLI: "1" } });
    assert.ok(r.stdout.includes("environment: gemini-cli"));
  });
});

describe("env.mjs", () => {
  setup();

  it("detect", () => {
    assert.equal(env.detect({ CLAUDECODE: "1" })[0], "claude-code");
    assert.equal(env.detect({ GEMINI_CLI: "1" })[0], "gemini-cli");
    // an installed Antigravity CLI exports ANTIGRAVITY_CLI_ALIAS into every shell: not a signal
    assert.equal(env.detect({ ANTIGRAVITY_CLI_ALIAS: "agy" })[0], "other");
    assert.equal(env.detect({ ANTIGRAVITY_CLI_ALIAS: "agy", ANTIGRAVITY_CONVERSATION_ID: "c-1" })[0], "antigravity");
    // Codex: CODEX_THREAD_ID is exported to its shell commands; CODEX_HOME alone is just a config path
    assert.equal(env.detect({ CODEX_THREAD_ID: "019a8f3c-1111-7222-8333-444444444444" })[0], "codex");
    assert.equal(env.detect({ CODEX_HOME: "/x" })[0], "other");
    assert.equal(env.detect({})[0], "other");
  });

  it("LONGRUN_ENV forces; the running agent beats the config; the config fills in when nothing is detected", () => {
    assert.equal(env.resolveEnvironment(p.root, { LONGRUN_ENV: "antigravity", CLAUDECODE: "1" })[0], "antigravity");
    p.write(".ai/long-run.yml", 'environment: "antigravity"\n');
    assert.deepEqual(env.resolveEnvironment(p.root, { CLAUDECODE: "1" }), ["claude-code", "CLAUDECODE / CLAUDE_CODE_* set"],
      "a project set up from Antigravity, run in Claude Code: Claude's hooks");
    assert.equal(env.resolveEnvironment(p.root, {})[0], "antigravity");
    assert.equal(env.detect({ CLAUDECODE: "1", ANTIGRAVITY_CONVERSATION_ID: "c-1" })[0], "antigravity", "leaked CLAUDE_* vars");
  });

  it("a stale hook entry whose script does not exist here is not an installed hook", () => {
    p.write(".claude/settings.local.json", JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command",
      command: 'f="$CLAUDE_PROJECT_DIR/scripts/status.mjs"; [ -f "$f" ] && node "$f" --hook || true # smart-long-run' }] }] } }));
    assert.ok(env.describe(p.root, { LONGRUN_ENV: "claude-code" }).continuity.includes("Stop hook NOT installed"));
  });

  it("goal mode and grill-me are the skill's own protocol in every agent", () => {
    for (const e of ["claude-code", "gemini-cli", "antigravity", "codex", "other"]) {
      const info = env.describe(p.root, { LONGRUN_ENV: e });
      assert.equal(info.goal.use, "skill", e);
      assert.ok(info.goal.how.includes("references/goal.md"), e);
      assert.ok(info.grill_me.how.includes("references/grill-me.md"), e);
    }
    // Antigravity: the session's own model for the light classes (its tier aliases run its newest generation)
    const ag = env.describe(p.root, { LONGRUN_ENV: "antigravity" });
    assert.deepEqual([ag.models.explore.pass, ag.models.implement.pass, ag.models.verifier.pass], ["inherit", "inherit", "pro"]);
    assert.deepEqual(ag.warnings, []);
    const cx = env.describe(p.root, { LONGRUN_ENV: "codex" });
    assert.equal(cx.models.verifier.pass, "(omit model)");
    assert.ok(cx.subagents.includes("spawn_agent") && cx.questions.includes("request_user_input"));
    assert.deepEqual(cx.warnings, []);
  });

  it("continuity names the stop hook of each agent, and says when it is installed", () => {
    for (const [e, event] of [["claude-code", "Stop"], ["gemini-cli", "AfterAgent"], ["antigravity", "Stop"], ["codex", "Stop"]]) {
      assert.ok(env.describe(p.root, { LONGRUN_ENV: e }).continuity.includes(`${event} hook NOT installed`), e);
      assert.equal(p.run("install-hook.sh", ["--env", e]).status, 0);
      assert.ok(env.describe(p.root, { LONGRUN_ENV: e }).continuity.includes(`${event} hook installed`), e);
    }
    assert.ok(env.describe(p.root, { LONGRUN_ENV: "other" }).usage.includes("tokens n/a"));
  });

  it("budget shows the default and an explicit none", () => {
    assert.equal(env.budget(p.root), "time 4h (default) · tokens 10M (default)");
    p.write(".ai/long-run.yml", 'limits:\n  max_duration: "90m"\n  max_tokens: 0\n');
    assert.equal(env.budget(p.root), "time 90m · tokens none");
  });

  it("adapter override", () => {
    p.write(".ai/long-run.yml", 'adapters:\n  goal: "native"\n  grill_me: "skill"\n');
    assert.equal(env.describe(p.root, { LONGRUN_ENV: "gemini-cli" }).goal.use, "native");
    assert.equal(env.describe(p.root, { LONGRUN_ENV: "antigravity" }).grill_me.use, "skill");
  });

  it("Antigravity: flash / flash-lite for the light classes is warned about (it ran gemini-4-hydrogen under a Flash session)", () => {
    p.write(".ai/long-run.yml", 'models:\n  explore: "flash-lite"\n  implement: "flash"\n  verifier: "pro"\n');
    const w = env.describe(p.root, { LONGRUN_ENV: "antigravity" }).warnings;
    assert.equal(w.length, 1);
    assert.match(w[0], /models\.explore\/implement .*newest model generation.*"inherit"/);
    assert.equal(env.describe(p.root, { LONGRUN_ENV: "antigravity" }).models.explore.pass, "flash_lite", "an explicit choice is still passed on");
    assert.equal(env.describe(p.root, { LONGRUN_ENV: "gemini-cli" }).warnings.length, 0, "Gemini CLI's aliases are its own");
  });

  it("model mismatch warning", () => {
    p.write(".ai/long-run.yml", 'models:\n  explore: "flash-lite"\n');
    assert.ok(env.describe(p.root, { LONGRUN_ENV: "claude-code" }).warnings.length);
    assert.equal(env.describe(p.root, { LONGRUN_ENV: "gemini-cli" }).warnings.length, 0);
    // unset classes fall back to the environment default
    assert.match(env.describe(p.root, { LONGRUN_ENV: "claude-code" }).models.verifier.pass, /^match /);
  });

  it("CLI --get and --json", () => {
    assert.equal(p.run("env.mjs", ["--get", "environment"], { env: { LONGRUN_ENV: "gemini-cli" } }).stdout.trim(), "gemini-cli");
    const info = JSON.parse(p.run("env.mjs", ["--json"], { env: { LONGRUN_ENV: "antigravity" } }).stdout);
    assert.equal(info.environment, "antigravity");
    assert.equal(info.goal.use, "skill");
  });
});

describe("install-commands.sh", () => {
  setup();

  it("claude-code: install, keep a foreign file, uninstall", () => {
    p.write(".claude/commands/grill-me.md", "mine\n");
    const r = p.run("install-commands.sh", ["--env", "claude-code"]);
    assert.equal(r.status, 0, r.stderr);
    const cmd = p.read(".claude/commands/long-run.md");
    assert.ok(cmd.includes("references/goal.md"));
    assert.ok(cmd.includes("$ARGUMENTS"));
    assert.equal(p.read(".claude/commands/grill-me.md"), "mine\n");
    assert.ok(r.stdout.includes("not ours"));
    assert.ok(env.describe(p.root, { LONGRUN_ENV: "claude-code" }).goal.how.includes(path.join(".claude", "commands", "long-run.md")));
    p.run("install-commands.sh", ["--env", "claude-code", "--uninstall"]);
    assert.ok(!p.exists(".claude/commands/long-run.md"));
    assert.ok(p.exists(".claude/commands/grill-me.md"));
  });

  it("never installs /goal (Claude Code has its own) and removes the one it wrote before", () => {
    p.write(".claude/commands/goal.md", "---\ndescription: x\n---\n<!-- smart-long-run: goal adapter -->\nold\n");
    let r = p.run("install-commands.sh", ["--env", "claude-code"]);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(!p.exists(".claude/commands/goal.md"));
    assert.ok(r.stdout.includes("replaced by /long-run"));
    p.write(".claude/commands/goal.md", "the user's own /goal\n"); // not ours: never touched
    r = p.run("install-commands.sh", ["--env", "claude-code"]);
    assert.equal(p.read(".claude/commands/goal.md"), "the user's own /goal\n");
    p.run("install-commands.sh", ["--env", "claude-code", "--uninstall"]);
    assert.equal(p.read(".claude/commands/goal.md"), "the user's own /goal\n");
  });

  it("gemini-cli writes TOML", () => {
    const r = p.run("install-commands.sh", ["--env", "gemini-cli"]);
    assert.equal(r.status, 0, r.stderr);
    const t = p.read(".gemini/commands/grill-me.toml");
    assert.ok(t.includes('prompt = """'));
    assert.ok(t.includes("{{args}}"));
    assert.ok(t.includes("references/grill-me.md"));
    assert.ok(p.exists(".gemini/commands/long-run.toml"));
    assert.ok(!p.exists(".gemini/commands/goal.toml"));
  });

  it("antigravity has no command files", () => {
    const r = p.run("install-commands.sh", ["--env", "antigravity"]);
    assert.equal(r.status, 0);
    assert.ok(r.stdout.includes("plain words"));
    assert.ok(!p.exists(".claude"));
    assert.ok(!p.exists(".gemini"));
  });
});

describe("install-hook.sh", () => {
  setup();

  it("merges into existing settings, replaces itself and uninstalls cleanly", () => {
    const other = { type: "command", command: "echo other" };
    p.write(".claude/settings.local.json", JSON.stringify({ permissions: { allow: ["Bash(ls)"] }, hooks: { Stop: [{ hooks: [other] }] } }));
    for (let i = 0; i < 2; i++) assert.equal(p.run("install-hook.sh", ["--env", "claude-code"]).status, 0);
    let s = JSON.parse(p.read(".claude/settings.local.json"));
    assert.deepEqual(s.permissions, { allow: ["Bash(ls)"] });
    assert.equal(s.hooks.Stop.length, 2); // the foreign hook + ours, once
    assert.ok(s.hooks.Stop[1].hooks[0].command.includes("node"));
    assert.ok(s.hooks.Stop[1].hooks[0].command.includes("stop-hook.mjs"));
    assert.ok(s.hooks.Stop[1].hooks[0].command.includes("--env claude-code"));
    p.run("install-hook.sh", ["--env", "claude-code", "--uninstall"]);
    s = JSON.parse(p.read(".claude/settings.local.json"));
    assert.deepEqual(s.hooks.Stop, [{ hooks: [other] }]);
  });

  it("replaces a hook installed before 1.3 (status.mjs --hook)", () => {
    const old = { hooks: [{ type: "command", command: 'f="/x/status.mjs"; [ -f "$f" ] && node "$f" --hook || true # smart-long-run' }] };
    p.write(".claude/settings.local.json", JSON.stringify({ hooks: { Stop: [old] } }));
    assert.equal(p.run("install-hook.sh", ["--env", "claude-code"]).status, 0);
    const stop = JSON.parse(p.read(".claude/settings.local.json")).hooks.Stop;
    assert.equal(stop.length, 1);
    assert.ok(stop[0].hooks[0].command.includes("stop-hook.mjs"));
  });

  it("gemini-cli: AfterAgent in .gemini/settings.json, timeout in ms, foreign hooks kept", () => {
    const other = { hooks: [{ name: "gsd", type: "command", command: "node x.js" }] };
    p.write(".gemini/settings.json", JSON.stringify({ ui: { theme: "dark" }, hooks: { AfterAgent: [other], BeforeTool: [other] } }));
    for (let i = 0; i < 2; i++) assert.equal(p.run("install-hook.sh", ["--env", "gemini-cli"]).status, 0);
    let s = JSON.parse(p.read(".gemini/settings.json"));
    assert.deepEqual(s.ui, { theme: "dark" });
    assert.deepEqual(s.hooks.BeforeTool, [other]);
    assert.equal(s.hooks.AfterAgent.length, 2);
    const ours = s.hooks.AfterAgent[1].hooks[0];
    assert.deepEqual([ours.name, ours.type, ours.timeout], ["smart-long-run", "command", 60000]);
    assert.ok(ours.command.includes("--env gemini-cli"));
    assert.ok(!p.exists(".claude"));
    p.run("install-hook.sh", ["--env", "gemini-cli", "--uninstall"]);
    s = JSON.parse(p.read(".gemini/settings.json"));
    assert.deepEqual(s.hooks, { AfterAgent: [other], BeforeTool: [other] });
  });

  it("antigravity: a named Stop hook in .agents/hooks.json, timeout in seconds, others kept", () => {
    const lint = { PostToolUse: [{ matcher: "run_command", hooks: [{ command: "./lint.sh" }] }] };
    p.write(".agents/hooks.json", JSON.stringify({ "lint-checker": lint }));
    for (let i = 0; i < 2; i++) assert.equal(p.run("install-hook.sh", ["--env", "antigravity"]).status, 0);
    let s = JSON.parse(p.read(".agents/hooks.json"));
    assert.deepEqual(s["lint-checker"], lint);
    assert.equal(s["smart-long-run"].Stop.length, 1); // flat list of handlers, no matcher
    const h = s["smart-long-run"].Stop[0];
    assert.deepEqual([h.type, h.timeout], ["command", 60]);
    assert.ok(h.command.includes("--env antigravity"));
    p.run("install-hook.sh", ["--env", "antigravity", "--uninstall"]);
    s = JSON.parse(p.read(".agents/hooks.json"));
    assert.deepEqual(s, { "lint-checker": lint });
  });

  it("codex: Stop in .codex/hooks.json, timeout in seconds, absolute script path, foreign hooks kept", () => {
    const other = { hooks: [{ type: "command", command: "echo other" }] };
    p.write(".codex/hooks.json", JSON.stringify({ hooks: { Stop: [other], PreToolUse: [{ matcher: "Bash", ...other }] } }));
    for (let i = 0; i < 2; i++) assert.equal(p.run("install-hook.sh", ["--env", "codex"]).status, 0);
    let s = JSON.parse(p.read(".codex/hooks.json"));
    assert.equal(s.hooks.Stop.length, 2);
    assert.equal(s.hooks.PreToolUse.length, 3, "the foreign PreToolUse hook is kept, edit-guard and spawn-hook added once");
    assert.match(s.hooks.PreToolUse[1].hooks[0].command, /edit-guard\.mjs.*--env codex/);
    assert.match(s.hooks.PreToolUse[2].hooks[0].command, /spawn-hook\.mjs.*--env codex/);
    assert.equal(s.hooks.PreToolUse[2].matcher, "spawn_agent");
    const ours = s.hooks.Stop[1].hooks[0];
    assert.deepEqual([ours.type, ours.timeout], ["command", 60]);
    assert.ok(ours.command.includes("--env codex") && !ours.command.includes("$CLAUDE_PROJECT_DIR"));
    assert.ok(env.describe(p.root, { LONGRUN_ENV: "codex" }).continuity.includes("Stop hook installed"));
    p.run("install-hook.sh", ["--env", "codex", "--uninstall"]);
    s = JSON.parse(p.read(".codex/hooks.json"));
    assert.deepEqual(s.hooks.Stop, [other]);
    assert.deepEqual(s.hooks.PreToolUse, [{ matcher: "Bash", ...other }]);
    assert.ok(!p.exists(".claude"));
    assert.equal(p.run("install-hook.sh", ["--env", "codex", "--user"]).status, 0);
    assert.ok(fs.existsSync(path.join(p.home, ".codex/hooks.json")));
    assert.equal(p.run("install-hook.sh", ["--env", "codex", "--user"], { env: { CODEX_HOME: path.join(p.tmp, "ch") } }).status, 0);
    assert.ok(fs.existsSync(path.join(p.tmp, "ch/hooks.json")));
  });

  it("--user writes to the agent's home config", () => {
    assert.equal(p.run("install-hook.sh", ["--env", "antigravity", "--user"]).status, 0);
    assert.ok(fs.existsSync(path.join(p.home, ".gemini/config/hooks.json")));
    assert.equal(p.run("install-hook.sh", ["--env", "gemini-cli", "--user"]).status, 0);
    assert.ok(fs.existsSync(path.join(p.home, ".gemini/settings.json")));
    assert.ok(!p.exists(".agents") && !p.exists(".gemini"));
  });

  it("the installed command runs without node on PATH (nvm/fnm, desktop app)", () => {
    assert.equal(p.run("install-hook.sh", ["--env", "claude-code"]).status, 0);
    const cmd = JSON.parse(p.read(".claude/settings.local.json")).hooks.Stop[0].hooks[0].command;
    p.write(".longrun/STATE.md", "run: x\nphase: execution\nstatus: IN_PROGRESS\n");
    p.register("s1");
    const r = spawnSync("/bin/sh", ["-c", cmd], {
      cwd: p.root, encoding: "utf8", input: JSON.stringify({ session_id: "s1", cwd: p.root }),
      env: { PATH: "/usr/bin:/bin", HOME: p.home, CLAUDE_CONFIG_DIR: p.claude, CLAUDE_PROJECT_DIR: p.root },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).decision, "block"); // the hook really ran
  });

  it("refuses to touch invalid JSON", () => {
    p.write(".claude/settings.local.json", "{ nope");
    const r = p.run("install-hook.sh", ["--env", "claude-code"]);
    assert.notEqual(r.status, 0);
    assert.equal(p.read(".claude/settings.local.json"), "{ nope");
  });
});

describe("new-run.sh mode", () => {
  setup();
  beforeEach(() => {
    fs.rmSync(path.join(p.state, "LOG.md"));
    fs.rmSync(path.join(p.state, "DONE.md"));
  });
  const st = (rel) => path.join(p.state, rel);

  it("auto is lean, full is full, a flag wins — and every run has a PLAN.md", () => {
    p.write(".ai/long-run.yml", 'mode: "auto"\n');
    assert.equal(p.run("new-run.sh", ["a"]).status, 0);
    assert.ok(fs.existsSync(st("a/PLAN.md")));
    assert.ok(fs.readFileSync(st("a/STATE.md"), "utf8").includes("mode: lean"));
    assert.equal(p.run("new-run.sh", ["b", "--full"]).status, 0);
    assert.ok(fs.existsSync(st("b/PLAN.md")));
    p.write(".ai/long-run.yml", 'mode: "full"\n');
    p.run("new-run.sh", ["c"]);
    assert.ok(fs.existsSync(st("c/PLAN.md")));
    p.run("new-run.sh", ["d", "--lean"]);
    assert.ok(fs.existsSync(st("d/PLAN.md")));
    assert.ok(fs.readFileSync(st("d/STATE.md"), "utf8").includes("mode: lean"));
  });

  it("a run starts with a budget unless the config says none", () => {
    assert.equal(p.run("new-run.sh", ["a"]).status, 0);
    let state = fs.readFileSync(st("a/STATE.md"), "utf8");
    assert.match(state, /^budget_time: 4h\b/m);
    assert.match(state, /^budget_tokens: 10M\b/m);
    p.write(".ai/long-run.yml", 'limits:\n  max_duration: "none"\n  max_tokens: 0\n');
    p.run("new-run.sh", ["b"]);
    state = fs.readFileSync(st("b/STATE.md"), "utf8");
    assert.match(state, /^budget_time: none\b/m);
    assert.match(state, /^budget_tokens: none\b/m);
    p.write(".ai/long-run.yml", 'limits:\n  max_duration: ""\n  max_tokens: "2M"\n'); // "" from an older init = unset
    p.run("new-run.sh", ["c"]);
    state = fs.readFileSync(st("c/STATE.md"), "utf8");
    assert.match(state, /^budget_time: 4h\b/m);
    assert.match(state, /^budget_tokens: 2M\b/m);
  });
});

describe("manage-memory.sh", () => {
  setup();

  it("add, dedupe, replace, remove, stats", () => {
    const mm = (...args) => p.run("manage-memory.sh", args);
    assert.equal(mm("--add", "--section", "known pitfalls", "--entry", "TS 7 needs NodeNext").status, 0);
    assert.ok(mm("--add", "-s", "Known Pitfalls", "-e", "TS 7 needs NodeNext").stdout.includes("already exists"));
    mm("--add", "-s", "Custom Notes", "-e", "x");
    mm("--replace", "nodenext", "--with", "TS 7 rejects Node10; use NodeNext");
    let mem = p.read(".ai/long-run-memory.md");
    assert.ok(mem.includes("## Known Pitfalls\n\n- TS 7 rejects Node10; use NodeNext"));
    assert.ok(mem.indexOf("## Run History") < mem.indexOf("## Custom Notes")); // default sections first
    assert.ok(mm("--stats").stdout.includes("Custom Notes (custom): 1 entries"));
    mm("--remove", "node10", "--section", "Known Pitfalls");
    mem = p.read(".ai/long-run-memory.md");
    assert.ok(!mem.includes("Node10"));
  });

  it("refuses the guide's example lines and a learning filed under Run History", () => {
    const mm = (...args) => p.run("manage-memory.sh", args);
    const ex = "TypeScript 7 rejects `module: CommonJS` + `moduleResolution: Node10` (TS5108/TS5110); use NodeNext.";
    const r = mm("--add", "-s", "Known Pitfalls", "-e", ex);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /example from references\/memory-guide\.md/);
    const h = mm("--add", "-s", "Run History", "-e", "Tests need the db container up");
    assert.equal(h.status, 2);
    assert.match(h.stderr, /one line per run/);
    assert.equal(mm("--add", "-s", "Run History", "-e", "2026-11-28 · chat-web · DONE · 22/22 · 51m · 2.7M tok").status, 0);
    const mem = p.read(".ai/long-run-memory.md");
    assert.ok(!mem.includes("TypeScript 7") && !mem.includes("db container") && mem.includes("chat-web · DONE"));
  });
});

describe("hook root resolution", () => {
  setup();

  it("a per-run dir reads the project config", () => {
    // Regression: hooks were never found for .longrun/<slug> (the default layout).
    p.write(".ai/long-run.yml", 'hooks:\n  post_grill_me: "smart-plan-review"\n  pre_execution: "echo ok > hook-ran.txt"\n');
    const run = path.join(p.state, "demo");
    fs.mkdirSync(run);
    fs.writeFileSync(path.join(p.state, "current"), "demo\n");
    assert.equal(hook.runHook("post_grill_me", run).status, "invoke_skill");
    const res = hook.runHook("pre_execution", run);
    assert.equal(res.status, "executed");
    assert.equal(res.exit_code, 0);
    assert.ok(p.exists("hook-ran.txt")); // ran from the project root
  });

  it("projectRoot", () => {
    const run = path.join(p.state, "demo");
    fs.mkdirSync(run);
    fs.writeFileSync(path.join(p.state, "current"), "demo\n");
    fs.mkdirSync(path.join(p.home, ".ai")); // the global config dir must not be taken as the project
    const root = fs.realpathSync(p.root);
    assert.equal(config.projectRoot(run), root);
    assert.equal(config.projectRoot(p.state), root);
    fs.mkdirSync(path.join(p.root, ".ai"));
    assert.equal(config.projectRoot(run), root);
  });

  it("there is no telemetry hook", () => {
    assert.ok(!hook.KNOWN_HOOKS.includes("telemetry"));
  });
});
