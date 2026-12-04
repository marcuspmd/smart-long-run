/** D71: `plan.mjs start` rewrites `by:` without eating the space before the next `|` field. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { parsePlan } from "../scripts/state.mjs";
import { SCRIPTS, project } from "./helpers.mjs";

let p;
const plan = (...a) => spawnSync(process.execPath, [path.join(SCRIPTS, "plan.mjs"), p.state, ...a], { encoding: "utf8" });
const read = () => fs.readFileSync(path.join(p.state, "PLAN.md"), "utf8");
const setup = (line) => {
  fs.writeFileSync(path.join(p.state, "PLAN.md"), `# Plan\n\n## Stage 1 — x · sequential\n\n- [ ] T1.1 first (D1) | by: main\n${line}\n`);
};
beforeEach(() => {
  p = project();
  p.writeState({ phase: "execution" });
  fs.writeFileSync(path.join(p.state, "LOG.md"), "# Log\n");
});
afterEach(() => p.cleanup());

describe("start rewrites by: keeping the rest of the line", () => {
  it("by: in the middle keeps ' | after:' and after is still parsed", () => {
    setup("- [ ] T1.2 x (D2) | by: main | after: T1.1");
    const r = plan("start", "T1.2", "--by", "subagent");
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(read(), /\| by: subagent \| after: T1\.1/);
    const t = parsePlan(p.state).tasks.find((x) => x.id === "T1.2");
    assert.equal(t.by, "subagent");
    assert.deepEqual(t.after, ["T1.1"]);
  });

  it("by: last on the line", () => {
    setup("- [ ] T1.2 x (D2) | by: main");
    const r = plan("start", "T1.2", "--by", "subagent");
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(read(), /T1\.2 x \(D2\) \| by: subagent\n/);
    assert.equal(parsePlan(p.state).tasks.find((x) => x.id === "T1.2").by, "subagent");
  });

  it("files: a.js | by: main | after: T1.1", () => {
    setup("- [ ] T1.2 x (D2) | files: a.js | by: main | after: T1.1");
    const r = plan("start", "T1.2", "--by", "subagent");
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(read(), /\| files: a\.js \| by: subagent \| after: T1\.1/);
    const t = parsePlan(p.state).tasks.find((x) => x.id === "T1.2");
    assert.equal(t.by, "subagent");
    assert.deepEqual(t.after, ["T1.1"]);
  });
});
