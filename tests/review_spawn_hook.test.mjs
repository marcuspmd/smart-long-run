/** Code-review findings D25: spawn hook vs post_plan, hand-logged verifier, refused spawns. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { decide } from "../scripts/spawn-hook.mjs";
import { project } from "./helpers.mjs";
import { fmtLocal } from "../scripts/lib.mjs";

let p;
const SID = "sess-main";
const call = (input) =>
  decide({ session_id: SID, cwd: p.root, hook_event_name: "PreToolUse", tool_name: "Agent", tool_input: input }, {}, "claude-code");
const log = () => fs.readFileSync(path.join(p.state, "LOG.md"), "utf8");
const plan = () => fs.readFileSync(path.join(p.state, "PLAN.md"), "utf8");
const PLAN = "# Plan\n\n## Stage 1 — All · parallel\n- [ ] T1.1 first (D1) | by: main\n  - how: x\n- [ ] T2.1 second (D1) | by: main\n  - how: y\n";
const count = (re) => (log().match(re) || []).length;

beforeEach(() => {
  p = project();
  p.writeState({ phase: "execution" });
  fs.writeFileSync(path.join(p.state, "LOG.md"), "# Log\n");
  fs.writeFileSync(path.join(p.state, "PLAN.md"), PLAN);
  p.register({ id: SID, provider: "claude" });
});
afterEach(() => p.cleanup());

describe("spawn hook auto-start", () => {
  it("does not start a step while the post_plan review is pending and every step is pending", () => {
    p.write(".ai/long-run.yml", "hooks:\n  post_plan: review the plan\n");
    call({ description: "[implement] T1.1 first", prompt: "x", model: "sonnet" });
    assert.equal(plan(), PLAN);
    assert.match(log(), /spawn \(implement/);
  });

  it("starts the step and syncs STATE.md when no review is pending", () => {
    call({ description: "[implement] T1.1 first", prompt: "x", model: "sonnet" });
    assert.match(plan(), /- \[~\] T1\.1/);
    assert.match(fs.readFileSync(path.join(p.state, "STATE.md"), "utf8"), /T1\.1/);
  });

  it("does not start steps for explore or unclassified spawns", () => {
    call({ description: "[explore] map code for T2.1", prompt: "x", model: "haiku" });
    call({ description: "T1.1 something", prompt: "x", model: "sonnet" });
    assert.equal(plan(), PLAN);
  });
});

describe("spawn hook verifier", () => {
  const openRound = () => {
    fs.mkdirSync(path.join(p.state, "verification"), { recursive: true });
    fs.writeFileSync(path.join(p.state, "verification", "pending.json"), JSON.stringify({ started: new Date(Date.now() - 5 * 60_000).toISOString() }));
  };
  it("a hand-logged verifier entry is not a second verifier", () => {
    openRound();
    fs.appendFileSync(path.join(p.state, "LOG.md"), `\n## ${fmtLocal()} — spawn (verifier → sonnet): round 3\n`);
    call({ description: "round 3", prompt: "independent verifier", model: "sonnet" });
    assert.doesNotMatch(log(), /second verifier/);
    assert.equal(count(/— spawn \(verifier/g), 1);
  });
  it("a real earlier verifier launch is still flagged", () => {
    openRound();
    call({ description: "verification round", prompt: "independent verifier", model: "sonnet" });
    call({ description: "verification again", prompt: "independent verifier", model: "sonnet" });
    assert.match(log(), /second verifier for round 1/);
  });
});

describe("spawn hook refused entries", () => {
  it("a refused spawn does not make the retry a duplicate", () => {
    fs.appendFileSync(path.join(p.state, "LOG.md"), `\n## ${fmtLocal()} — spawn refused — implement asked for opus, models.implement is weaker: T1.1\n`);
    call({ description: "T1.1 first", prompt: "[implement]", model: "sonnet" });
    assert.match(log(), /spawn \(implement → sonnet\)/);
  });
  it("an escalation to another model is a new spawn", () => {
    fs.appendFileSync(path.join(p.state, "LOG.md"), `\n## ${fmtLocal()} — spawn (implement → sonnet): T1.1\n`);
    call({ description: "[implement] T1.1 escalated from sonnet: failed", prompt: "x", model: "opus" });
    assert.match(log(), /spawn \(implement → opus\)/);
  });
});
