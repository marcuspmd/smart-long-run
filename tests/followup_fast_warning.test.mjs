/** D32: the "closed Ns after its start" warning is skipped for a subagent step that has a spawn entry. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { SCRIPTS, project } from "./helpers.mjs";

let p;
beforeEach(() => { p = project(); p.writeState(); });
afterEach(() => p.cleanup());
const plan = (...a) => spawnSync(process.execPath, [path.join(SCRIPTS, "plan.mjs"), p.state, ...a], { encoding: "utf8" });
const run = (by, spawnLog) => {
  fs.writeFileSync(path.join(p.state, "PLAN.md"), `# Plan\n\n## Stage 1 — serial\n\n- [ ] T1.1 thing | by: ${by}\n`);
  fs.writeFileSync(path.join(p.state, "LOG.md"), "# Log\n");
  const s = plan("start", "T1.1", "--by", by);
  if (spawnLog) {
    const n = new Date(), z = (x) => String(x).padStart(2, "0");
    fs.appendFileSync(path.join(p.state, "LOG.md"),
      `\n## ${n.getFullYear()}-${z(n.getMonth() + 1)}-${z(n.getDate())} ${z(n.getHours())}:${z(n.getMinutes())} — spawn (implement → sonnet): T1.1 — thing\n`);
  }
  const r = plan("done", "T1.1", "--summary", "implemented the thing");
  return r.stdout + r.stderr;
};

describe("fast close warning", () => {
  it("by: main still warns", () => assert.match(run("main", false), /closed .* after its start/));
  it("by: subagent without a spawn entry still warns", () => assert.match(run("subagent", false), /closed .* after its start/));
  it("by: subagent with a spawn entry naming the step does not warn", () => {
    const out = run("subagent", true);
    assert.match(out, /done T1\.1/);
    assert.doesNotMatch(out, /closed .* after its start/);
  });
});
