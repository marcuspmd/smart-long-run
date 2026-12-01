/** PreToolUse on the subagent tool: every spawn logged with its class and model; a too-strong model refused. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { spawnLog } from "../scripts/audit.mjs";
import { models } from "../scripts/env.mjs";
import { classOf, decide, stepIds } from "../scripts/spawn-hook.mjs";
import { project } from "./helpers.mjs";

let p;
const SID = "sess-main";
const call = (input, extra = {}, tool = "Agent") =>
  decide({ session_id: SID, cwd: p.root, hook_event_name: "PreToolUse", tool_name: tool, tool_input: input, ...extra }, {}, "claude-code");
const log = () => fs.readFileSync(path.join(p.state, "LOG.md"), "utf8");
const BRIEF = '----- brief T4.1 (subagent, class implement · name it "T4.1 Monorepo") -----\nYou implement ONE step…';

beforeEach(() => {
  p = project();
  p.writeState({ phase: "execution" });
  fs.writeFileSync(path.join(p.state, "LOG.md"), "# Log\n");
  p.register({ id: SID, provider: "claude" });
});
afterEach(() => p.cleanup());

describe("spawn hook", () => {
  it("logs the spawn in the shape the audit reads", () => {
    assert.equal(call({ description: "T4.1 Monorepo", prompt: BRIEF, model: "sonnet" }), null);
    assert.match(log(), /— spawn \(implement → sonnet\): T4\.1 Monorepo\n/);
    assert.deepEqual(spawnLog(p.state).map((e) => [e.kind, e.model, e.ids]), [["implement", "sonnet", ["T4.1"]]]);
    call({ description: "T4.1 Monorepo", prompt: BRIEF, model: "sonnet" });
    assert.equal(spawnLog(p.state).length, 1, "the same spawn a moment later is not logged twice");
  });

  it("refuses an implement subagent with no model (the main session's opus) or a stronger one, naming the model to pass", () => {
    assert.match(call({ description: "T4.1 Monorepo", prompt: BRIEF }), /models\.implement is sonnet.*model: "sonnet"/);
    assert.match(call({ description: "T4.1 Monorepo", prompt: BRIEF, model: "opus" }), /would run on opus/);
    assert.match(log(), /spawn refused — implement asked for inherit/);
    assert.equal(spawnLog(p.state).length, 0, "a refused spawn is not a spawn for the audit");
  });

  it("lets through escalations, complex work, a weaker model, unclassified spawns, subagents and other sessions", () => {
    assert.equal(call({ description: "T4.1 escalated from sonnet: missed the rounding rule", prompt: BRIEF, model: "opus" }), null);
    assert.equal(call({ description: "[complex] T5.1 sync engine" }), null);
    assert.equal(call({ description: "[mechanical] rename", model: "haiku" }), null);
    assert.equal(call({ description: "look around" }), null);
    assert.equal(call({ description: "T4.2", prompt: BRIEF }, { agent_id: "a1" }), null);
    assert.equal(call({ description: "T4.2", prompt: BRIEF }, { session_id: "other" }), null);
    assert.match(log(), /spawn \(unclassified → inherit\): look around/);
  });

  it("a verifier is told apart by its description or prompt", () => {
    assert.equal(classOf({ description: "verificação final" }), "verifier");
    assert.equal(classOf({ description: "x", prompt: "You are an independent verifier." }), "verifier");
    assert.equal(classOf({ description: "[explore] map the payment module" }), "explore");
    assert.equal(classOf({ description: "T1.3 ai-modules e2e fix", prompt: "[implement] T1.3 Repo … make the spec pass" }), "implement");
    assert.equal(classOf({ description: "T1.3 fix", prompt: "Fix it. Notes: [implement] later" }), null, "only a tag opening the brief");
    assert.deepEqual(stepIds({ description: "T3.10, T3.11", prompt: "and T3.12" }), ["T3.10", "T3.11", "T3.12"]);
  });

  it("models.* \"auto\" means the environment default, never the model name \"auto\"", () => {
    p.write(".ai/long-run.yml", 'models:\n  implement: "auto"\n  explore: ""\n');
    const m = models(p.root, "claude-code");
    assert.equal(m.implement.pass, "sonnet");
    assert.equal(m.explore.pass, "haiku");
  });
});
