/** D21: a round is judged against the scope it opened with — criteria delivered while the verifier worked are not "missing". */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { markPending, readRounds, record, scope } from "../scripts/verification.mjs";
import { project } from "./helpers.mjs";

let p;
const DONE = `# Done criteria

## Task-specific
- [ ] D1 — one | verify: \`node -e 0\` | files: src/one/** | attempts: 0
- [ ] D2 — two | verify: \`node -e 0\` | files: src/two/** | attempts: 0

## Independent verification
`;
const plan = (s1, s2) => `# Plan\n\n## Stage 1 — x · parallel\n- [${s1}] T1.1 One (D1) | files: src/one/** | by: subagent\n  - how: x\n- [${s2}] T1.2 Two (D2) | files: src/two/** | by: subagent\n  - how: x\n`;
const ids = (s) => s.judge.map((j) => j.id);

beforeEach(() => {
  p = project();
  p.writeState({ phase: "execution", gate: "approved" });
  fs.writeFileSync(path.join(p.state, "DONE.md"), DONE);
});
afterEach(() => p.cleanup());

describe("record uses the scope frozen by `scope`", () => {
  it("early: a criterion delivered while the verifier worked is not reported as not judged", () => {
    fs.writeFileSync(path.join(p.state, "PLAN.md"), plan("x", "~"));
    const s = scope(p.state, { early: true });
    assert.deepEqual(ids(s), ["D1"]);
    markPending(p.state, true, ids(s));
    fs.writeFileSync(path.join(p.state, "PLAN.md"), plan("x", "x")); // D2 delivered meanwhile
    assert.deepEqual(ids(scope(p.state, { early: true })), ["D1", "D2"]);
    const r = record(p.state, "- D1: PASSED — ok\n\n## Final verdict\nAPPROVED\n", { early: true });
    assert.deepEqual(r.missing, []);
    assert.equal(r.rec.missing, undefined);
    assert.equal(r.rec.final, "PARTIAL");
    assert.ok(readRounds(p.state).at(-1).early);
  });

  it("regular: a criterion of the frozen scope that the verifier skips is still INCOMPLETE", () => {
    const s = scope(p.state);
    assert.deepEqual(ids(s), ["D1", "D2"]);
    markPending(p.state, false, ids(s));
    const r = record(p.state, "- D1: PASSED — ok\n\n## Final verdict\nAPPROVED\n");
    assert.deepEqual(r.missing, ["D2"]);
    assert.equal(r.rec.final, "INCOMPLETE");
  });

  it("without a frozen scope it falls back to the current one", () => {
    const r = record(p.state, "- D1: PASSED — ok\n\n## Final verdict\nAPPROVED\n");
    assert.deepEqual(r.missing, ["D2"]);
    assert.equal(r.rec.final, "INCOMPLETE");
  });
});
