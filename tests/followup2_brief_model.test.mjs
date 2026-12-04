/** D43: the step brief names the model to pass (models.implement of the detected environment). */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { models } from "../scripts/env.mjs";
import { subagentBrief } from "../scripts/plan.mjs";
import { project } from "./helpers.mjs";

let p;
const task = { id: "T1", title: "Thing", details: [], criteria: ["D1"], files: ["a.mjs"] };
beforeEach(() => { p = project(); });
afterEach(() => p.cleanup());

describe("subagentBrief model", () => {
  it("carries model: models.implement.config in claude-code", () => {
    process.env.LONGRUN_ENV = "claude-code";
    const want = models(p.root, "claude-code").implement.config;
    const head = subagentBrief(p.state, task).split("\n")[0];
    assert.ok(head.includes(`class implement · model: "${want}" · name it "T1 Thing"`), head);
  });

  it("omits the piece, without breaking, when the model is inherit (environment other)", () => {
    process.env.LONGRUN_ENV = "other";
    const head = subagentBrief(p.state, task).split("\n")[0];
    assert.ok(head.includes('class implement · name it "T1 Thing"'), head);
    assert.ok(!head.includes("model:"));
  });
});
