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

  it("claude-code with every option", () => {
    p.write("package.json", '{"scripts":{"test":"vitest","lint":"eslint ."}}');
    const r = p.run("init.sh", ["--defaults", "--env", "claude-code", "--hooks", "review", "--language", "en",
      "--mode", "lean", "--budget-time", "3h", "--budget-tokens", "5M", "--unversioned",
      "--criterion", 'No new "TODO"', "--no-auto-memory"]);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(!p.read(".ai/long-run.yml").includes("{{"));
    assert.equal(cfg("environment"), "claude-code");
    assert.deepEqual(env.CLASSES.map((c) => cfg(`models.${c}`)), ["haiku", "haiku", "sonnet", "opus", "opus"]);
    assert.equal(cfg("hooks.post_grill_me"), "smart-plan-review");
    assert.equal(cfg("hooks.post_plan"), "smart-plan-review");
    assert.equal(cfg("hooks.post_verification"), "smart-code-review");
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
    assert.equal(cfg("models.verifier"), "pro");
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
      ["--defaults", "--env", "vscode"], ["--defaults", "--hooks", "all"]]) {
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
    // an installed Antigravity CLI exports ANTIGRAVITY_* everywhere: not a signal
    assert.equal(env.detect({ ANTIGRAVITY_CLI_ALIAS: "agy" })[0], "other");
    assert.equal(env.detect({})[0], "other");
  });

  it("LONGRUN_ENV and config win", () => {
    assert.equal(env.resolveEnvironment(p.root, { LONGRUN_ENV: "antigravity", CLAUDECODE: "1" })[0], "antigravity");
    p.write(".ai/long-run.yml", 'environment: "antigravity"\n');
    assert.equal(env.resolveEnvironment(p.root, { CLAUDECODE: "1" })[0], "antigravity");
  });

  it("adapters are native only in Antigravity", () => {
    let info = env.describe(p.root, { LONGRUN_ENV: "antigravity" });
    assert.equal(info.goal.use, "native");
    assert.equal(info.grill_me.use, "native");
    assert.equal(info.models.explore.pass, "flash_lite");
    for (const e of ["claude-code", "gemini-cli", "other"]) {
      info = env.describe(p.root, { LONGRUN_ENV: e });
      assert.equal(info.goal.use, "skill", e);
      assert.ok(info.grill_me.how.includes("references/grill-me.md"), e);
    }
  });

  it("adapter override", () => {
    p.write(".ai/long-run.yml", 'adapters:\n  goal: "native"\n  grill_me: "skill"\n');
    assert.equal(env.describe(p.root, { LONGRUN_ENV: "gemini-cli" }).goal.use, "native");
    assert.equal(env.describe(p.root, { LONGRUN_ENV: "antigravity" }).grill_me.use, "skill");
  });

  it("model mismatch warning", () => {
    p.write(".ai/long-run.yml", 'models:\n  explore: "flash-lite"\n');
    assert.ok(env.describe(p.root, { LONGRUN_ENV: "claude-code" }).warnings.length);
    assert.equal(env.describe(p.root, { LONGRUN_ENV: "gemini-cli" }).warnings.length, 0);
    // unset classes fall back to the environment default
    assert.equal(env.describe(p.root, { LONGRUN_ENV: "claude-code" }).models.verifier.pass, "opus");
  });

  it("CLI --get and --json", () => {
    assert.equal(p.run("env.mjs", ["--get", "environment"], { env: { LONGRUN_ENV: "gemini-cli" } }).stdout.trim(), "gemini-cli");
    const info = JSON.parse(p.run("env.mjs", ["--json"], { env: { LONGRUN_ENV: "antigravity" } }).stdout);
    assert.equal(info.goal.use, "native");
  });
});

describe("install-commands.sh", () => {
  setup();

  it("claude-code: install, keep a foreign file, uninstall", () => {
    p.write(".claude/commands/grill-me.md", "mine\n");
    const r = p.run("install-commands.sh", ["--env", "claude-code"]);
    assert.equal(r.status, 0, r.stderr);
    const goal = p.read(".claude/commands/goal.md");
    assert.ok(goal.includes("references/goal.md"));
    assert.ok(goal.includes("$ARGUMENTS"));
    assert.equal(p.read(".claude/commands/grill-me.md"), "mine\n");
    assert.ok(r.stdout.includes("not ours"));
    assert.ok(env.describe(p.root, { LONGRUN_ENV: "claude-code" }).goal.how.includes(path.join(".claude", "commands", "goal.md")));
    p.run("install-commands.sh", ["--env", "claude-code", "--uninstall"]);
    assert.ok(!p.exists(".claude/commands/goal.md"));
    assert.ok(p.exists(".claude/commands/grill-me.md"));
  });

  it("gemini-cli writes TOML", () => {
    const r = p.run("install-commands.sh", ["--env", "gemini-cli"]);
    assert.equal(r.status, 0, r.stderr);
    const t = p.read(".gemini/commands/grill-me.toml");
    assert.ok(t.includes('prompt = """'));
    assert.ok(t.includes("{{args}}"));
    assert.ok(t.includes("references/grill-me.md"));
  });

  it("antigravity is native", () => {
    const r = p.run("install-commands.sh", ["--env", "antigravity"]);
    assert.equal(r.status, 0);
    assert.ok(r.stdout.includes("native"));
    assert.ok(!p.exists(".claude"));
  });
});

describe("install-hook.sh", () => {
  setup();

  it("merges into existing settings, replaces itself and uninstalls cleanly", () => {
    const other = { type: "command", command: "echo other" };
    p.write(".claude/settings.local.json", JSON.stringify({ permissions: { allow: ["Bash(ls)"] }, hooks: { Stop: [{ hooks: [other] }] } }));
    for (let i = 0; i < 2; i++) assert.equal(p.run("install-hook.sh").status, 0);
    let s = JSON.parse(p.read(".claude/settings.local.json"));
    assert.deepEqual(s.permissions, { allow: ["Bash(ls)"] });
    assert.equal(s.hooks.Stop.length, 2); // the foreign hook + ours, once
    assert.ok(s.hooks.Stop[1].hooks[0].command.includes("node"));
    assert.ok(s.hooks.Stop[1].hooks[0].command.includes("status.mjs"));
    p.run("install-hook.sh", ["--uninstall"]);
    s = JSON.parse(p.read(".claude/settings.local.json"));
    assert.deepEqual(s.hooks.Stop, [{ hooks: [other] }]);
  });

  it("the installed command runs without node on PATH (nvm/fnm, desktop app)", () => {
    assert.equal(p.run("install-hook.sh").status, 0);
    const cmd = JSON.parse(p.read(".claude/settings.local.json")).hooks.Stop[0].hooks[0].command;
    p.write(".longrun/STATE.md", "run: x\nphase: execution\nstatus: IN_PROGRESS\n");
    const r = spawnSync("/bin/sh", ["-c", cmd], {
      cwd: p.root, encoding: "utf8", input: JSON.stringify({ cwd: p.root }),
      env: { PATH: "/usr/bin:/bin", HOME: p.home, CLAUDE_CONFIG_DIR: p.claude, CLAUDE_PROJECT_DIR: p.root },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).decision, "block"); // the hook really ran
  });

  it("refuses to touch invalid JSON", () => {
    p.write(".claude/settings.local.json", "{ nope");
    const r = p.run("install-hook.sh");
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

  it("auto is lean, full is full, a flag wins", () => {
    p.write(".ai/long-run.yml", 'mode: "auto"\n');
    assert.equal(p.run("new-run.sh", ["a"]).status, 0);
    assert.ok(!fs.existsSync(st("a/PLAN.md")));
    assert.ok(fs.readFileSync(st("a/STATE.md"), "utf8").includes("mode: lean"));
    assert.equal(p.run("new-run.sh", ["b", "--full"]).status, 0);
    assert.ok(fs.existsSync(st("b/PLAN.md")));
    p.write(".ai/long-run.yml", 'mode: "full"\n');
    p.run("new-run.sh", ["c"]);
    assert.ok(fs.existsSync(st("c/PLAN.md")));
    p.run("new-run.sh", ["d", "--lean"]);
    assert.ok(!fs.existsSync(st("d/PLAN.md")));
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
