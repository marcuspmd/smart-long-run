/** D66: a stage title with a mode word in the name and the real mode after the last · or | */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { parsePlan } from "../scripts/state.mjs";
import { project } from "./helpers.mjs";

let p;
beforeEach(() => { p = project(); });
afterEach(() => p.cleanup());
const stage = (title) => {
  fs.writeFileSync(path.join(p.state, "PLAN.md"), `# Plan\n\n${title}\n\n- [ ] T3.1 x | files: a/**\n`);
  return parsePlan(p.state).stages.find((s) => s.n === 3);
};

describe("stage title: mode after the last · or |", () => {
  it("'API — sequential — then UI · parallel' is stage 'API — sequential — then UI', parallel", () => {
    const s = stage("## Stage 3 — API — sequential — then UI · parallel");
    assert.equal(s.name, "API — sequential — then UI");
    assert.equal(s.mode, "parallel");
  });
  it("same with |", () => {
    const s = stage("## Stage 3 — API — sequential — then UI | parallel");
    assert.equal(s.name, "API — sequential — then UI");
    assert.equal(s.mode, "parallel");
  });
  it("keeps an optional '— text' tail", () => {
    const s = stage("## Stage 3 — API — sequential — then UI · parallel — por arquivo");
    assert.equal(s.name, "API — sequential — then UI");
    assert.equal(s.mode, "parallel");
  });
  it("plain titles are read as before", () => {
    const s = stage("## Stage 3 — Base UI · sequential");
    assert.equal(s.name, "Base UI");
    assert.equal(s.mode, "sequential");
  });
});
