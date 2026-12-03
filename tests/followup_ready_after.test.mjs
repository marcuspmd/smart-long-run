/** D30: an `after:` on a PLAN.md step line (step ids and/or criterion ids) is honoured by "ready now". */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { readySteps } from "../scripts/plan.mjs";
import { project } from "./helpers.mjs";

let p;
beforeEach(() => { p = project(); p.writeState(); });
afterEach(() => p.cleanup());
const write = (plan, done) => {
  fs.writeFileSync(path.join(p.state, "PLAN.md"), "# Plan\n\n## Stage 1 — parallel\n\n" + plan.join("\n") + "\n");
  if (done) fs.writeFileSync(path.join(p.state, "DONE.md"), "# Done criteria\n\n" + done.join("\n") + "\n");
};
const ready = () => readySteps(p.state).map((t) => t.id);

describe("step-line after:", () => {
  it("waits for every named step", () => {
    const mk = (m2) => [
      "- [x] T1.1 a | files: a/**", `- [${m2}] T1.2 b | files: b/**`,
      "- [ ] T2.1 docs | after: T1.1, T1.2 | files: docs/**"];
    write(mk("~"));
    assert.ok(!ready().includes("T2.1"), ready().join());
    write(mk("x"));
    assert.ok(ready().includes("T2.1"), ready().join());
  });
  it("waits for a named criterion", () => {
    const d = (m) => [`- [${m}] D1 (R1) — x | verify: true | attempts: 0`];
    write(["- [ ] T1.1 docs | after: D1 | files: docs/**"], d(" "));
    assert.ok(!ready().includes("T1.1"));
    write(["- [ ] T1.1 docs | after: D1 | files: docs/**"], d("x"));
    assert.ok(ready().includes("T1.1"));
  });
});
