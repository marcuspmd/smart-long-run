import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import * as hook from "../scripts/hook.mjs";
import * as telemetry from "../scripts/telemetry.mjs";
import { project } from "./helpers.mjs";

describe("decision log (telemetry.mjs writes LOG.md only)", () => {
  let p;
  beforeEach(() => { p = project(); });
  afterEach(() => p.cleanup());

  it("records an event with its rationale", () => {
    p.writeState({ phase: "contract" });
    const entry = telemetry.recordEvent({
      stateDir: p.state,
      event: "gate_decision",
      decision: "Adopt SQLite for testing",
      rationale: "Eliminates external Docker dependencies",
      evidence: "Docker daemon not running in container",
      metadata: { source: "grill-me" },
    });
    assert.equal(entry.event, "gate_decision");
    assert.equal(entry.decision, "Adopt SQLite for testing");
    assert.equal(entry.rationale, "Eliminates external Docker dependencies");
    assert.equal(entry.phase, "contract");

    assert.ok(!fs.existsSync(path.join(p.state, "telemetry.jsonl"))); // LOG.md is the only diary
    const events = telemetry.readEvents(p.state);
    assert.equal(events.length, 1);
    assert.equal(events[0].metadata.source, "grill-me");

    const log = fs.readFileSync(path.join(p.state, "LOG.md"), "utf8");
    assert.ok(log.includes("DECISION [gate_decision]: Adopt SQLite for testing"));
    assert.ok(log.includes("Rationale: Eliminates external Docker dependencies"));
    assert.ok(log.includes("Evidence: Docker daemon not running in container"));
  });

  it("CLI records and lists decisions", () => {
    p.writeState({ phase: "execution" });
    const r = p.run("telemetry.mjs", [p.state, "--event", "change_of_approach", "--decision", "Switch to regex parser",
      "--rationale", "AST parser choked on multiline templates", "--evidence", "SyntaxError on line 42",
      "--meta", "attempt=3", "who=verifier", "--json"]);
    assert.equal(r.status, 0, r.stderr);
    const data = JSON.parse(r.stdout);
    assert.equal(data.event, "change_of_approach");
    assert.equal(data.decision, "Switch to regex parser");
    assert.deepEqual(data.metadata, { attempt: "3", who: "verifier" });

    const list = p.run("telemetry.mjs", [p.state, "--decisions"]);
    assert.equal(list.status, 0);
    assert.ok(list.stdout.includes("Switch to regex parser"));
    assert.ok(list.stdout.includes("AST parser choked on multiline templates"));
  });
});

describe("lifecycle hooks", () => {
  let p;
  beforeEach(() => {
    p = project();
    p.writeState({ phase: "contract" });
    fs.mkdirSync(path.join(p.root, ".ai"), { recursive: true });
  });
  afterEach(() => p.cleanup());

  it("post_grill_me delegates to a skill", () => {
    p.write(".ai/long-run.yml", 'hooks:\n  post_grill_me: "smart-plan-review"\n');
    const res = hook.runHook("post_grill_me", p.state, { reason: "Validate plan after grill-me interview" });
    assert.equal(res.status, "invoke_skill");
    assert.equal(res.skill, "smart-plan-review");
    assert.ok(res.message.includes("smart-plan-review"));
    assert.ok(telemetry.readEvents(p.state).some((e) => e.event === "hook_post_grill_me"));
  });

  it("a command hook is executed", () => {
    const cmd = `echo 'validation_ok' > '${p.state}/validated.txt'`;
    p.write(".ai/long-run.yml", `hooks:\n  pre_execution: "${cmd}"\n`);
    const res = hook.runHook("pre_execution", p.state, { reason: "Pre-flight check" });
    assert.equal(res.status, "executed");
    assert.equal(res.exit_code, 0);
    assert.ok(fs.readFileSync(path.join(p.state, "validated.txt"), "utf8").includes("validation_ok"));
  });

  it("CLI run prints the skill to invoke", () => {
    p.write(".ai/long-run.yml", 'hooks:\n  post_plan: "smart-plan-review"\n');
    const missing = p.run("hook.mjs", ["run", "post_plan", p.state]);
    assert.equal(missing.status, 0, missing.stderr);
    assert.match(missing.stdout, /'smart-plan-review' \(hook post_plan\) is not installed[\s\S]*hook\.mjs skip post_plan/);
    // e2e-flows: installed in .agents/skills, which Claude Code's Skill tool does not list — "not installed", skipped
    p.write(".agents/skills/smart-plan-review/SKILL.md", "---\nname: smart-plan-review\n---\n");
    const r = p.run("hook.mjs", ["run", "post_plan", p.state]);
    assert.ok(r.stdout.includes("Run skill 'smart-plan-review'"));
    assert.match(r.stdout, /read .*\.agents\/skills\/smart-plan-review\/SKILL\.md and follow it/);
    assert.equal(p.run("hook.mjs", ["get", "post_plan"]).stdout.trim(), "smart-plan-review");
    assert.equal(p.run("hook.mjs", ["get", "post_contract"]).status, 1);
  });

  it("a skill hook is pending until done or skipped is recorded; running it is not doing it", () => {
    p.write(".ai/long-run.yml", 'hooks:\n  post_plan: "smart-plan-review"\n  post_execution: "node -e 0"\n');
    assert.equal(hook.hookPending(p.state, "post_plan"), "smart-plan-review");
    p.run("hook.mjs", ["run", "post_plan", p.state]);
    assert.equal(hook.hookPending(p.state, "post_plan"), "smart-plan-review", "the delegation line is not the review");
    assert.equal(p.run("hook.mjs", ["done", "post_plan", p.state]).status, 2, "done needs --evidence");
    assert.equal(p.run("hook.mjs", ["done", "post_plan", p.state, "--evidence", "2 findings, both fixed"]).status, 0);
    assert.equal(hook.hookPending(p.state, "post_plan"), "");
    assert.equal(hook.hookPending(p.state, "post_execution"), "node -e 0");
    p.run("hook.mjs", ["run", "post_execution", p.state]);
    assert.equal(hook.hookPending(p.state, "post_execution"), "", "a command counts once executed");
    assert.equal(hook.hookPending(p.state, "post_contract"), "");
  });
});

describe("per-run state folders", () => {
  let p;
  beforeEach(() => { p = project(); });
  afterEach(() => p.cleanup());

  it("parallel runs stay isolated and --all lists them", () => {
    for (const slug of ["task-alpha", "task-beta"]) {
      const r = p.run("new-run.sh", [slug, "--lean"]);
      assert.equal(r.status, 0, r.stderr);
    }
    const alpha = path.join(p.state, "task-alpha");
    const beta = path.join(p.state, "task-beta");
    assert.ok(fs.existsSync(path.join(alpha, "STATE.md")));
    assert.ok(fs.existsSync(path.join(beta, "STATE.md")));
    assert.ok(!fs.existsSync(path.join(alpha, "telemetry.jsonl")));
    assert.ok(fs.existsSync(path.join(alpha, "usage.json")));

    fs.writeFileSync(path.join(alpha, "STATE.md"), "run: task-alpha\nstatus: IN_PROGRESS\n");
    fs.writeFileSync(path.join(beta, "STATE.md"), "run: task-beta\nstatus: DONE\n");

    const r = p.run("status.mjs", ["--all", "--json"]);
    assert.equal(r.status, 0, r.stderr);
    const runs = JSON.parse(r.stdout);
    assert.equal(runs.length, 2);
    assert.deepEqual(new Set(runs.map((x) => x.run)), new Set(["task-alpha", "task-beta"]));
  });
});
