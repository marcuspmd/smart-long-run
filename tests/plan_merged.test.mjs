/** plan.mjs done in one call: --verify the step's criteria first, --start/--next the following steps, --note in the log. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { parsePlan } from "../scripts/state.mjs";
import { SCRIPTS, project } from "./helpers.mjs";

let p;
const plan = (...args) => spawnSync(process.execPath, [path.join(SCRIPTS, "plan.mjs"), p.state, ...args], { encoding: "utf8" });
const read = (n) => fs.readFileSync(path.join(p.state, n), "utf8");
const status = (id) => parsePlan(p.state).tasks.find((t) => t.id === id).status;
const writeDone = (d1 = "node -e 0") => fs.writeFileSync(path.join(p.state, "DONE.md"), "# Done criteria\n\n## Task-specific\n" +
  `- [ ] D1 (R1) — first | verify: \`${d1}\` exits 0 | files: src/a* | attempts: 0\n` +
  "- [ ] D2 (R2) — second | verify: `node -e 0` exits 0 | after: D1 | files: src/b* | attempts: 0\n");

beforeEach(() => {
  p = project();
  p.writeState({ phase: "execution" });
  writeDone();
  fs.writeFileSync(path.join(p.state, "PLAN.md"), [
    "# Plan", "",
    "## Stage 1 — First · sequential", "> one thing",
    "- [ ] T1.1 First thing (D1) | files: src/a* | by: main", "  - how: write a", "  - check: `node -e 0`", "",
    "## Stage 2 — Second · sequential", "> after the first",
    "- [ ] T2.1 Second thing (D2) | files: src/b* | by: main", "  - how: write b", "  - check: `node -e 0`", "",
  ].join("\n"));
  assert.equal(plan("start", "T1.1").status, 0);
});
afterEach(() => p.cleanup());

describe("plan.mjs done, merged", () => {
  it("--start starts the next step in the same call", () => {
    const r = plan("done", "T1.1", "--summary", "built the first thing", "--start", "T2.1");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(status("T1.1"), "done");
    assert.equal(status("T2.1"), "active");
    assert.match(read("LOG.md"), /step started: T2\.1/);
    assert.doesNotMatch(r.stdout, /ready NOW/, "no hint to start what was just started");
  });

  it("--next starts every ready step", () => {
    const r = plan("done", "T1.1", "--summary", "built the first thing", "--next");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(status("T2.1"), "active");
  });

  it("--note adds a line to the step's log entry", () => {
    plan("done", "T1.1", "--summary", "built the first thing", "--note", "kept the old API for now");
    assert.match(read("LOG.md"), /step done: T1\.1[^\n]*\n(- [^\n]*\n)*- note: kept the old API for now/);
  });

  it("--verify runs the step's criteria first; a failure records nothing", () => {
    writeDone("exit 3");
    const bad = plan("done", "T1.1", "--summary", "built the first thing", "--verify");
    assert.equal(bad.status, 1);
    assert.match(bad.stdout + bad.stderr, /D1\s+FAIL/);
    assert.equal(status("T1.1"), "active");
    writeDone();
    const ok = plan("done", "T1.1", "--summary", "built the first thing", "--verify");
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /D1\s+PASS/);
    assert.equal(status("T1.1"), "done");
    assert.ok(fs.existsSync(path.join(p.state, "evidence.jsonl")));
  });
});

describe("plan.mjs done --verify, split criterion", () => {
  it("a criterion shared with a step not done yet is not run", () => {
    fs.writeFileSync(path.join(p.state, "PLAN.md"), read("PLAN.md").replace("T2.1 Second thing (D2)", "T2.1 Second thing (D1)"));
    writeDone("exit 3");
    const r = plan("done", "T1.1", "--summary", "built the first thing", "--verify");
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.doesNotMatch(r.stdout, /D1\s+FAIL/);
  });
});
