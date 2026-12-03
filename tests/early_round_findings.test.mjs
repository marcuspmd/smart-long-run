/** D20: status/summary count rounds since the last follow-up; spawn hook: verifier starts no step, second verifier is logged. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { decide } from "../scripts/spawn-hook.mjs";
import { summarize } from "../scripts/summary.mjs";
import { spawnSync } from "node:child_process";
import { project, SCRIPTS } from "./helpers.mjs";
import { fmtLocal } from "../scripts/lib.mjs";

let p;
const SID = "sess-main";
const call = (input) =>
  decide({ session_id: SID, cwd: p.root, hook_event_name: "PreToolUse", tool_name: "Agent", tool_input: input }, {}, "claude-code");
const log = () => fs.readFileSync(path.join(p.state, "LOG.md"), "utf8");
const PLAN = "# Plan\n\n## Stage 1 — All · parallel\n- [ ] T1.1 first (D1) | by: main\n  - how: x\n";

beforeEach(() => {
  p = project();
  p.writeState({ phase: "execution" });
  fs.writeFileSync(path.join(p.state, "PLAN.md"), PLAN);
  p.register({ id: SID, provider: "claude" });
});
afterEach(() => p.cleanup());

describe("summary / status: rounds since the follow-up", () => {
  const rounds = (list) => {
    fs.mkdirSync(path.join(p.state, "verification"), { recursive: true });
    fs.writeFileSync(path.join(p.state, "verification", "rounds.jsonl"), list.map((r) => JSON.stringify(r)).join("\n") + "\n");
  };
  it("counts regular rounds from the last follow-up and keeps the run total", () => {
    const old = new Date(Date.now() - 3 * 3600_000), now = new Date(Date.now() + 60_000);
    fs.appendFileSync(path.join(p.state, "LOG.md"), `\n## ${fmtLocal(new Date(Date.now() - 3600_000))} — follow-up 2 — reopened\n`);
    rounds([{ round: 1, at: old.toISOString() }, { round: 2, at: old.toISOString() }, { round: 3, at: now.toISOString() },
      { round: 4, at: now.toISOString(), early: true }]);
    const s = summarize(p.state);
    assert.equal(s.followup, 2);
    assert.equal(s.round_since_followup, 1);
    assert.equal(s.verification_round, 3);
    assert.equal(s.early_rounds, 1);
  });
  it("has no follow-up fields set without a follow-up", () => {
    rounds([{ round: 1, at: new Date().toISOString() }]);
    const s = summarize(p.state);
    assert.equal(s.followup, null);
    assert.equal(s.round_since_followup, null);
  });
  it("status prints the since-follow-up line", () => {
    const now = new Date(Date.now() + 60_000);
    fs.appendFileSync(path.join(p.state, "LOG.md"), `\n## ${fmtLocal(new Date(Date.now() - 3600_000))} — follow-up 1 — reopened\n`);
    rounds([{ round: 1, at: now.toISOString() }]);
    const r = spawnSync(process.execPath, [path.join(SCRIPTS, "status.mjs"), p.state], { encoding: "utf8" });
    assert.match(r.stdout, /round 1\/\S+ since follow-up 1 \(run total 1\)/);
  });
});

describe("spawn hook: verifier", () => {
  it("does not auto-start a step named by a verifier spawn", () => {
    call({ description: "verifier T1.1", prompt: "independent verifier", model: "sonnet" });
    assert.equal(fs.readFileSync(path.join(p.state, "PLAN.md"), "utf8"), PLAN);
    assert.ok(!fs.existsSync(path.join(p.state, ".plan-starts.json")));
  });
  it("logs a relaunched verifier with the same description as second verifier", () => {
    fs.mkdirSync(path.join(p.state, "verification"), { recursive: true });
    fs.writeFileSync(path.join(p.state, "verification", "pending.json"), JSON.stringify({ started: new Date(Date.now() - 5 * 60_000).toISOString() }));
    const input = { description: "verification round", prompt: "independent verifier", model: "sonnet" };
    call(input);
    call(input);
    assert.equal((log().match(/— spawn \(verifier/g) || []).length, 2);
    assert.match(log(), /second verifier for round 1/);
  });
});
