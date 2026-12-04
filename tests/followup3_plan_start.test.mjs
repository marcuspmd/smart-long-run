/** D57: start respects max_parallel_agents in "ready too", honours `by: main` of the PLAN, done does not call a confirmed subagent step "fast", brief uses .pass. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { models } from "../scripts/env.mjs";
import { subagentBrief } from "../scripts/plan.mjs";
import { SCRIPTS, assistant, project, user } from "./helpers.mjs";

let p;
const plan = (...a) => spawnSync(process.execPath, [path.join(SCRIPTS, "plan.mjs"), p.state, ...a], { encoding: "utf8" });
const writePlan = (text) => fs.writeFileSync(path.join(p.state, "PLAN.md"), text);
beforeEach(() => {
  p = project();
  p.writeState({ phase: "execution" });
  fs.writeFileSync(path.join(p.state, "LOG.md"), "# Log\n");
});
afterEach(() => p.cleanup());

describe("start: max_parallel_agents and 'ready too'", () => {
  it("with the cap reached, the ready step is 'next, as each one finishes'", () => {
    p.write(".ai/long-run.yml", "limits:\n  max_parallel_agents: 2\n");
    writePlan("# Plan\n\n## Stage 1 — par · parallel\n\n- [ ] T1.1 a | files: a/** | by: subagent\n- [ ] T1.2 b | files: b/** | by: subagent\n- [ ] T1.3 c | files: c/** | by: subagent\n");
    const r = plan("start", "T1.1", "T1.2");
    assert.equal(r.status, 0, r.stderr);
    assert.match(fs.readFileSync(path.join(p.state, "PLAN.md"), "utf8"), /\[~\] T1\.1 a[\s\S]*\[~\] T1\.2 b[\s\S]*\[ \] T1\.3 c/);
    assert.match(r.stdout, /ready next \(limits\.max_parallel_agents 2 reached\): T1\.3 — start each as one finishes/);
    assert.doesNotMatch(r.stdout, /ready too/);
    assert.doesNotMatch(r.stdout, /T1\.3 in this same turn/);
  });

  it("with room for part of them, only those go in 'ready too'; the rest in 'ready next'", () => {
    p.write(".ai/long-run.yml", "limits:\n  max_parallel_agents: 2\n");
    writePlan("# Plan\n\n## Stage 1 — par · parallel\n\n- [ ] T1.1 a | files: a/** | by: subagent\n- [ ] T1.2 b | files: b/** | by: subagent\n- [ ] T1.3 c | files: c/** | by: subagent\n");
    const r = plan("start", "T1.1");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /ready too .*: start T1\.2 in this same turn/);
    assert.match(r.stdout, /ready next \(limits\.max_parallel_agents 2 reached\): T1\.3/);
  });
});

describe("start: by: main written in the PLAN", () => {
  it("a sequential by: main step above the handoff goes to a subagent (exit 0) with a note naming --by main --deviation; no error loop", () => {
    writePlan("# Plan\n\n## Stage 1 — serial\n\n- [ ] T1.1 thing | by: main\n  - detail already filled\n");
    p.register("s1");
    p.writeTranscript("s1", [assistant(new Date(), "m1", { cr: 200_000 })]);
    const r = plan("start", "T1.1");
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /T1\.1 says by: main in PLAN\.md.*goes to a subagent.*--by main --deviation/);
    assert.match(fs.readFileSync(path.join(p.state, "PLAN.md"), "utf8"), /- \[~\] T1\.1/);
    assert.equal(plan("start", "T1.1").status, 0);
  });

  it("--by main --deviation still keeps it in the main session", () => {
    writePlan("# Plan\n\n## Stage 1 — serial\n\n- [ ] T1.1 thing | by: main\n");
    p.register("s1");
    p.writeTranscript("s1", [assistant(new Date(), "m1", { cr: 200_000 })]);
    const r = plan("start", "T1.1", "--by", "main", "--deviation", "quick edit");
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.doesNotMatch(r.stdout, /says by: main in PLAN\.md/);
  });
});

describe("done: fast close of a confirmed subagent step", () => {
  it("does not warn 'closed … after its start'", () => {
    writePlan("# Plan\n\n## Stage 1 — serial\n\n- [ ] T1.1 thing | by: subagent\n");
    assert.equal(plan("start", "T1.1").status, 0);
    p.writeTranscript("s1", [user(new Date()), assistant(new Date(), "m0")]);
    p.writeTranscript("s1", [user(new Date(Date.now() + 1000)), assistant(new Date(Date.now() + 2000), "m1")], { subagent: "a1", meta: { agentType: "general-purpose", description: "T1.1 thing" } });
    p.register("s1");
    const r = plan("done", "T1.1", "--summary", "implemented the thing fully");
    assert.equal(r.status, 0, r.stderr);
    assert.match(fs.readFileSync(path.join(p.state, "LOG.md"), "utf8"), /confirmed: claude a1/);
    assert.doesNotMatch(r.stdout + r.stderr, /closed .* after its start/);
  });
});

describe("brief model", () => {
  it("uses models.implement.pass", () => {
    process.env.LONGRUN_ENV = "antigravity";
    p.write(".ai/long-run.yml", "models:\n  antigravity:\n    implement: gemini-3-pro\n");
    const m = models(p.root, "antigravity").implement;
    assert.notEqual(m.pass, m.config);
    assert.equal(m.pass, "gemini_3_pro");
    const head = subagentBrief(p.state, { id: "T1", title: "Thing", details: [], criteria: [], files: ["a.mjs"] }).split("\n")[0];
    assert.ok(head.includes(`model: "${m.pass}"`), head);
    assert.ok(!head.includes(`model: "${m.config}"`), head);
    delete process.env.LONGRUN_ENV;
  });
});

describe("done: ready NOW respects max_parallel_agents", () => {
  it("with the cap full of other subagents, a ready step is 'ready next'", () => {
    p.write(".ai/long-run.yml", "limits:\n  max_parallel_agents: 1\n");
    writePlan("# Plan\n\n## Stage 1 — par · parallel\n\n- [~] T1.1 a | files: a/** | by: subagent\n- [~] T1.2 b | files: b/** | by: subagent\n- [ ] T1.3 c | files: c/** | by: subagent\n");
    const r = plan("done", "T1.1", "--summary", "implemented the thing fully", "--files", "a/x.js");
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stdout, /ready NOW/);
    assert.match(r.stdout, /ready next \(limits\.max_parallel_agents 1 reached\): T1\.3/);
  });
});
