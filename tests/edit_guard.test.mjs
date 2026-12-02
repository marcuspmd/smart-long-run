/** PreToolUse guard: the main session does not write the files of steps that run in parallel. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { answer, decide, loudCommand, targets } from "../scripts/edit-guard.mjs";
import { SCRIPTS, project } from "./helpers.mjs";

let p;
const SID = "sess-main";
const plan = (...args) => spawnSync(process.execPath, [path.join(SCRIPTS, "plan.mjs"), p.state, ...args], { encoding: "utf8" });
const call = (tool, input, extra = {}) => decide({ session_id: SID, cwd: p.root, hook_event_name: "PreToolUse", tool_name: tool, tool_input: input, ...extra }, {});

beforeEach(() => {
  p = project();
  p.writeState({ phase: "plan" });
  fs.writeFileSync(path.join(p.state, "LOG.md"), "# Log\n");
  fs.writeFileSync(path.join(p.state, "DONE.md"), "# Done criteria\n\n## Task-specific\n" +
    "- [ ] D1 — temperature | verify: `node -e 0` | files: conv/temperatura.py | attempts: 0\n" +
    "- [ ] D2 — distance | verify: `node -e 0` | files: conv/distancia.py | attempts: 0\n" +
    "- [ ] D3 — cli | verify: `node -e 0` | after: D1, D2 | files: conv/__main__.py | attempts: 0\n");
  p.register({ id: SID, provider: "claude" }, { id: "thread-main", provider: "codex" }, { id: "conv-main", provider: "antigravity" });
  assert.equal(plan("draft", "--parallel", "2").status, 0);
});
afterEach(() => p.cleanup());

describe("edit guard", () => {
  it("denies the main session a parallel step's file and its test, naming the steps to launch", () => {
    const r = call("Write", { file_path: path.join(p.root, "conv/temperatura.py") });
    assert.match(r, /conv\/temperatura\.py belongs to step T1\.1 \(D1\).*with T1\.2.*plan\.mjs start T1\.1 T1\.2/);
    assert.match(call("Edit", { file_path: "tests/test_distancia.py" }), /belongs to step T1\.2/);
    assert.match(call("Bash", { command: "cat > conv/distancia.py <<'EOF'\nx\nEOF" }), /belongs to step T1\.2/);
  });

  it("a test named like a step's file in another monorepo package is not that step's (web-admin: index.spec.ts vs apps/web/index.html)", () => {
    fs.writeFileSync(path.join(p.state, "DONE.md"), "# Done criteria\n\n## Task-specific\n" +
      "- [ ] D1 — scaffold | verify: `node -e 0` | files: apps/web/index.html, apps/web/src/features/aircraft/** | attempts: 0\n" +
      "- [ ] D2 — api | verify: `node -e 0` | files: apps/api/src/** | attempts: 0\n");
    assert.equal(plan("draft", "--force", "--parallel", "2").status, 0);
    assert.equal(call("Write", { file_path: "packages/shared/src/__tests__/index.spec.ts" }), null);
    assert.equal(call("Write", { file_path: "packages/shared/src/__tests__/aircraft.spec.ts" }), null);
    assert.match(call("Write", { file_path: "apps/web/src/__tests__/index.spec.ts" }), /belongs to step/);
  });

  it("lets subagents, sequential steps, shared wiring and other sessions through", () => {
    assert.equal(call("Write", { file_path: "conv/temperatura.py" }, { agent_id: "a1", agent_type: "general-purpose" }), null);
    assert.equal(call("Write", { file_path: "conv/__main__.py" }), null, "the CLI step is sequential");
    assert.equal(call("Write", { file_path: "conv/__init__.py" }), null, "wiring is the main session's");
    assert.equal(call("Write", { file_path: "conv/temperatura.py" }, { session_id: "someone-else" }), null);
    assert.equal(call("Read", { file_path: "conv/temperatura.py" }), null);
  });

  it("stops guarding a step once it is done or has a valid deviation, and when the run is over", () => {
    assert.equal(plan("start", "T1.1", "--by", "main", "--deviation", "no subagent tool in this agent").status, 0);
    assert.equal(call("Write", { file_path: "conv/temperatura.py" }), null);
    assert.ok(call("Write", { file_path: "conv/distancia.py" }));
    p.writeState({ status: "DONE" });
    assert.equal(call("Write", { file_path: "conv/distancia.py" }), null);
  });

  it("denies the main session a test or build outside quiet.mjs, and only the main session", () => {
    assert.match(call("Bash", { command: "cd api && pnpm test" }), /quiet\.mjs .* -- <command>/);
    assert.equal(call("Bash", { command: "pnpm test" }, { agent_id: "a1" }), null);
    p.write(".ai/long-run.yml", "limits:\n  quiet_commands: false\n");
    assert.equal(call("Bash", { command: "pnpm test" }), null);
  });

  it("tells a loud command from a bounded or unrelated one", () => {
    for (const c of ["npm run build", "pnpm --filter web test:e2e", "CI=1 npx vitest run", "node --test tests/*.test.mjs", "pytest -q 2>&1", "ls; ./gradlew test",
      "pnpm vitest run", "yarn jest", "pnpm --filter web exec tsc", "./node_modules/.bin/vitest", "uv run pytest", "composer test",
      "turbo run test", "pnpm turbo build", "nx test api", "nx run api:build", "nx run-many -t lint", "bash -c 'npm test'",
      'sh -lc "cd api && yarn jest"', "yarn workspace web test", "mvn -q clean verify", "./gradlew :app:test", "make test-unit"]) {
      assert.ok(loudCommand(c), c);
    }
    for (const c of ["node /x/quiet.mjs .longrun -- npm test", 'node quiet.mjs d -- "npm run build && npm test"', "npm test | tail -20",
      "pnpm build > build.log 2>&1", "tsc --version", "git commit -m 'npm test'", "cat > a.sh <<'EOF'\nnpm test\nEOF", "npm install", "pnpm dev &",
      "mvn -v", "gradle tasks", "make check-deps", "pnpm add -D vitest", "bash -c 'npm test' | tail -5", "bash -c 'npm test > t.log'",
      'echo "bash -c \'npm test\'"', "uv run python app.py", "nx graph"]) {
      assert.equal(loudCommand(c), null, c);
    }
  });

  it("reads a command sent as argv (Codex)", () => {
    for (const command of [["npm", "test"], ["bash", "-lc", "pnpm test"]]) assert.match(call("Bash", { command }), /quiet\.mjs/, command.join(" "));
    assert.equal(call("Bash", { command: ["bash", "-lc", "pnpm test | tail -5"] }), null);
  });

  it("reads write targets out of shell commands", () => {
    assert.deepEqual(targets("Bash", { command: "echo a > x.py; cat f | tee -a log.txt" }), ["x.py", "log.txt"]);
    assert.deepEqual(targets("Bash", { command: "ls 2>/dev/null; echo x 1>&2" }), []);
  });

  it("Codex: apply_patch and shell calls of the main thread are denied; agent_id or another thread pass", () => {
    const cx = (tool, input, extra = {}) => decide({ session_id: "thread-main", turn_id: "t1", cwd: p.root, hook_event_name: "PreToolUse",
      model: "gpt", permission_mode: "default", tool_name: tool, tool_input: input, tool_use_id: "u1", transcript_path: null, ...extra }, {});
    const patch = "*** Begin Patch\n*** Add File: conv/temperatura.py\n+x\n*** End Patch\n";
    assert.match(cx("apply_patch", { command: patch }), /belongs to step T1\.1/);
    assert.match(cx("Bash", { command: `apply_patch <<'EOF'\n${patch.replace("temperatura", "distancia")}EOF` }), /belongs to step T1\.2/);
    assert.match(cx("Bash", { command: ["bash", "-lc", "echo x > conv/distancia.py"] }), /belongs to step T1\.2/);
    assert.equal(cx("apply_patch", { command: patch }, { agent_id: "sub-1", agent_type: "worker" }), null);
    assert.equal(cx("apply_patch", { command: patch }, { session_id: "thread-sub" }), null, "a spawned agent's own thread is not the owner");
    assert.equal(cx("apply_patch", { command: patch.replace("temperatura", "__main__") }), null);
  });

  it("Antigravity: write_file / edit_file / run_command of the main conversation are denied; a subagent's conversation passes", () => {
    const ag = (name, args, id = "conv-main") => decide({ conversationId: id, workspacePaths: [p.root], cwd: p.root, hookEventName: "PreToolUse",
      transcriptPath: "/nowhere/transcript_full.jsonl", lastUserInput: "build conv/distancia.py", toolCall: { id: "toolu_1", name, args }, stepIdx: 3 }, {});
    assert.match(ag("write_file", { Path: path.join(p.root, "conv/temperatura.py"), Content: "x" }), /belongs to step T1\.1/);
    assert.match(ag("edit_file", { Path: path.join(p.root, "conv/distancia.py"), Target: "a", Replacement: "b" }), /belongs to step T1\.2/);
    assert.match(ag("run_command", { CommandLine: "echo x >> conv/distancia.py" }), /belongs to step T1\.2/);
    assert.equal(ag("write_file", { Path: path.join(p.root, "conv/temperatura.py") }, "conv-subagent"), null);
    assert.equal(ag("write_file", { Path: path.join(p.root, "notes.txt") }), null, "lastUserInput is not a target");
    assert.equal(ag("view_file", { Path: path.join(p.root, "conv/temperatura.py") }), null);
  });

  it("answers each agent in its own format, and prints nothing to let a call through", () => {
    assert.equal(answer("antigravity", null), "", "Antigravity reads {} as deny and allow as auto-approve");
    assert.deepEqual(JSON.parse(answer("antigravity", "no")), { decision: "deny", reason: "no" });
    for (const e of ["claude-code", "codex"]) assert.equal(JSON.parse(answer(e, "no")).hookSpecificOutput.permissionDecision, "deny");
    const r = spawnSync(process.execPath, [path.join(SCRIPTS, "edit-guard.mjs"), "--env", "antigravity"], { encoding: "utf8",
      input: JSON.stringify({ conversationId: "conv-main", workspacePaths: [p.root], cwd: p.root, toolCall: { name: "write_file", args: { Path: path.join(p.root, "conv/temperatura.py") } } }) });
    assert.equal(JSON.parse(r.stdout).decision, "deny");
  });

  for (const [env, file, read] of [
    ["codex", ".codex/hooks.json", (o) => o.hooks.PreToolUse[0]],
    ["antigravity", ".agents/hooks.json", (o) => o["smart-long-run"].PreToolUse[0]],
  ]) {
    it(`is installed for ${env} too, and removed with the Stop hook`, () => {
      assert.equal(p.run("install-hook.sh", ["--env", env]).status, 0);
      const g = read(JSON.parse(fs.readFileSync(path.join(p.root, file), "utf8")));
      assert.match(g.matcher, env === "codex" ? /apply_patch/ : /write_file\|edit_file/);
      assert.match(g.hooks[0].command, new RegExp(`edit-guard\\.mjs" .*--env ${env}|edit-guard\\.mjs.*--env ${env}`));
      p.run("install-hook.sh", ["--env", env, "--uninstall"]);
      const after = JSON.parse(fs.readFileSync(path.join(p.root, file), "utf8"));
      assert.ok(!JSON.stringify(after).includes("edit-guard"));
    });
  }

  it("is not installed for Gemini CLI (its subagents look like the main session)", () => {
    assert.equal(p.run("install-hook.sh", ["--env", "gemini-cli"]).status, 0);
    assert.ok(!fs.readFileSync(path.join(p.root, ".gemini/settings.json"), "utf8").includes("edit-guard"));
  });

  it("is installed as a PreToolUse hook next to the Stop hook", () => {
    assert.equal(p.run("install-hook.sh", ["--env", "claude-code"]).status, 0);
    const s = JSON.parse(fs.readFileSync(path.join(p.root, ".claude/settings.local.json"), "utf8"));
    assert.equal(s.hooks.PreToolUse[0].matcher, "Write|Edit|MultiEdit|NotebookEdit|Bash");
    assert.match(s.hooks.PreToolUse[0].hooks[0].command, /edit-guard\.mjs/);
    p.run("install-hook.sh", ["--env", "claude-code", "--uninstall"]);
    const after = fs.existsSync(path.join(p.root, ".claude/settings.local.json")) ? JSON.parse(fs.readFileSync(path.join(p.root, ".claude/settings.local.json"), "utf8")) : {};
    assert.ok(!after.hooks?.PreToolUse, "uninstall removes it too");
  });
});
