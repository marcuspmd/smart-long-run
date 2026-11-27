/** PreToolUse guard: the main session does not write the files of steps that run in parallel. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { decide, targets } from "../scripts/edit-guard.mjs";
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
  p.register({ id: SID, provider: "claude" });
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

  it("reads write targets out of shell commands", () => {
    assert.deepEqual(targets("Bash", { command: "echo a > x.py; cat f | tee -a log.txt" }), ["x.py", "log.txt"]);
    assert.deepEqual(targets("Bash", { command: "ls 2>/dev/null; echo x 1>&2" }), []);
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
