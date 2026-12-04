/** D41: the spawn hook takes step ids only from the description/name, never from the prompt. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { decide, descIds, stepIds } from "../scripts/spawn-hook.mjs";
import { project } from "./helpers.mjs";

let p;
const SID = "sess-main";
const call = (input) =>
  decide({ session_id: SID, cwd: p.root, hook_event_name: "PreToolUse", tool_name: "Agent", tool_input: input }, {}, "claude-code");
const log = () => fs.readFileSync(path.join(p.state, "LOG.md"), "utf8");

beforeEach(() => {
  p = project();
  p.writeState({ phase: "execution" });
  fs.writeFileSync(path.join(p.state, "LOG.md"), "# Log\n");
  fs.writeFileSync(path.join(p.state, "PLAN.md"), "# Plan\n");
  p.register({ id: SID, provider: "claude" });
});
afterEach(() => p.cleanup());

describe("spawn hook ids come from the description only", () => {
  it("descIds ignores the prompt; stepIds still includes it", () => {
    const i = { description: "[implement] T2.3 x", prompt: "see T1.4 T3.1" };
    assert.deepEqual(descIds(i), ["T2.3"]);
    assert.deepEqual(stepIds(i), ["T2.3", "T1.4", "T3.1"]);
  });

  it("LOG title does not cite ids that only the prompt names", () => {
    call({ description: "[implement] T2.3 x", prompt: "like T1.4 and T3.1", model: "sonnet" });
    assert.match(log(), /T2\.3/);
    assert.doesNotMatch(log(), /T1\.4|T3\.1/);
  });

  it("verifier whose prompt cites T1.1 and description has no ids does not cite T1.1", () => {
    call({ description: "independent verifier", prompt: "verify T1.1 now", model: "sonnet" });
    assert.doesNotMatch(log(), /T1\.1/);
  });

  it("refusal cites only description ids", () => {
    const r = call({ description: "[implement] T2.3 x", prompt: "also T1.4", model: "opus" });
    assert.ok(r, "decide returned something");
    assert.match(log(), /spawn refused/);
    assert.match(log(), /T2\.3/);
    assert.doesNotMatch(log(), /T1\.4/);
  });
});
