/** Spawn hook: no duplicate of a hand-logged spawn, pending steps marked started, second verifier. */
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
const PLAN = "# Plan\n\n## Stage 1 — All · parallel\n- [ ] T1.1 first (D1) | by: main\n  - how: x\n- [ ] T1.4 fourth (D1) | by: main\n  - how: y\n- [~] T2.1 running (D1) | by: main\n  - how: z\n- [x] T2.2 finished (D1) | by: main\n  - how: w\n";

beforeEach(() => {
  p = project();
  p.writeState({ phase: "execution" });
  fs.writeFileSync(path.join(p.state, "LOG.md"), "# Log\n");
  fs.writeFileSync(path.join(p.state, "PLAN.md"), PLAN);
  p.register({ id: SID, provider: "claude" });
});
afterEach(() => p.cleanup());

describe("spawn hook: dedup, auto-start, second verifier", () => {
  it("does not log a spawn whose steps a recent hand-written entry already names", () => {
    fs.appendFileSync(path.join(p.state, "LOG.md"), `\n## ${fmtLocal()} — spawn (implement → sonnet): T1.1\n`);
    call({ description: "[implement] T1.1 first thing", prompt: "x", model: "sonnet" });
    assert.equal((log().match(/— spawn \(/g) || []).length, 1);
  });

  it("marks cited pending steps as started by a subagent, with the start recorded", () => {
    call({ description: "[implement] T1.1 first", prompt: "x", model: "sonnet" });
    assert.match(plan(), /- \[~\] T1\.1 first \(D1\) \| by: subagent/);
    assert.match(plan(), /- \[ \] T1\.4/);
    assert.match(log(), /started: T1\.1/);
    const s = JSON.parse(fs.readFileSync(path.join(p.state, ".plan-starts.json"), "utf8"));
    assert.ok(s["T1.1"] > 0);
  });

  it("starts steps even when the spawn itself is a duplicate of a manual entry", () => {
    fs.appendFileSync(path.join(p.state, "LOG.md"), `\n## ${fmtLocal()} — spawn (implement → sonnet): T1.1\n`);
    call({ description: "[implement] T1.1 first thing", prompt: "x", model: "sonnet" });
    assert.match(plan(), /- \[~\] T1\.1 first \(D1\) \| by: subagent/);
  });

  it("uses only ids named in the description, never ids found only in the prompt", () => {
    call({ description: "[implement] T1.4 fourth", prompt: "like T1.1 for example", model: "sonnet" });
    assert.match(plan(), /- \[~\] T1\.4 fourth \(D1\) \| by: subagent/);
    assert.match(plan(), /- \[ \] T1\.1/);
  });

  it("changes nothing for a step already active or done", () => {
    call({ description: "T2.1 T2.2 again", prompt: "x", model: "sonnet" });
    assert.equal(plan(), PLAN);
    assert.ok(!fs.existsSync(path.join(p.state, ".plan-starts.json")));
    assert.doesNotMatch(log(), /started:/);
  });

  it("titles a verifier spawned with a round open and one already launched as the second verifier", () => {
    fs.mkdirSync(path.join(p.state, "verification"), { recursive: true });
    const started = new Date(Date.now() - 5 * 60_000).toISOString();
    fs.writeFileSync(path.join(p.state, "verification", "pending.json"), JSON.stringify({ started }));
    call({ description: "verification round", prompt: "independent verifier", model: "sonnet" });
    assert.doesNotMatch(log(), /second verifier/);
    call({ description: "verifier again", prompt: "independent verifier", model: "sonnet" });
    assert.match(log(), /second verifier for round 1/);
  });
});
