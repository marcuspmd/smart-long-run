/** D51: stage headings with a glued separator before the mode still match. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { parsePlan } from "../scripts/state.mjs";
import { project } from "./helpers.mjs";

describe("stage heading regressions", () => {
  let p;
  beforeEach(() => { p = project(); p.writeState(); });
  afterEach(() => p.cleanup());
  const write = (txt) => fs.writeFileSync(path.join(p.state, "PLAN.md"), "# Plan\n\n" + txt);

  it("accepts a separator glued to the name", () => {
    write("## Stage 2 — Base UI· parallel\n\n- [ ] T2.1 a\n\n## Stage 3 — Base UI|parallel\n\n- [ ] T3.1 b\n");
    const st = parsePlan(p.state).stages;
    for (const n of [2, 3]) {
      const s = st.find((x) => x.n === n);
      assert.equal(s.mode, "parallel");
      assert.equal(s.name, "Base UI");
    }
  });

  it("keeps rejecting a mode glued inside a word", () => {
    write("## Etapa 3 — Base-parallel UI\n\n- [ ] T3.1 a\n");
    assert.equal(parsePlan(p.state).unrecognized.length, 1);
  });

  it("still accepts trailing text", () => {
    write("## Etapa 8 — x · paralelo por arquivo\n\n- [ ] T8.1 a\n");
    assert.equal(parsePlan(p.state).stages.find((s) => s.n === 8).mode, "parallel");
  });
});
