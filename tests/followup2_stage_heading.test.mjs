/** D40: stage headings with text after the mode; unrecognized headings become plan warnings. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { parsePlan } from "../scripts/state.mjs";
import { planWarnings } from "../scripts/waves.mjs";
import { project } from "./helpers.mjs";

describe("stage headings", () => {
  let p;
  beforeEach(() => { p = project(); p.writeState(); });
  afterEach(() => p.cleanup());
  const write = (txt) => fs.writeFileSync(path.join(p.state, "PLAN.md"), "# Plan\n\n" + txt);

  it("accepts text after the mode", () => {
    write("## Etapa 8 — x · paralelo por arquivo\n\n- [ ] T8.1 a\n\n## Stage 2 — Base-parallel UI · sequential\n\n- [ ] T2.1 b\n");
    const st = parsePlan(p.state).stages;
    assert.equal(st.find((s) => s.n === 8).mode, "parallel");
    assert.equal(st.find((s) => s.n === 2).mode, "sequential");
    assert.equal(st.find((s) => s.n === 2).name, "Base-parallel UI");
  });

  it("an unrecognized heading is a plan warning with its line", () => {
    write("## Etapa 3 — sem modo\n\n- [ ] T3.1 a\n");
    const plan = parsePlan(p.state);
    assert.equal(plan.unrecognized.length, 1);
    assert.equal(plan.unrecognized[0].line, 3);
    assert.ok(planWarnings(p.state).some((w) => /PLAN\.md line 3: stage heading not recognized/.test(w)), planWarnings(p.state).join("\n"));
  });

  it("a mode glued inside a word is not a mode", () => {
    write("## Etapa 3 — Base-parallel UI\n\n- [ ] T3.1 a\n");
    const plan = parsePlan(p.state);
    assert.equal(plan.unrecognized.length, 1);
    assert.ok(!plan.stages.some((s) => s.n === 3 && s.mode === "parallel"));
  });
});
