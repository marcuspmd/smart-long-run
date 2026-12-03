import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { runCriterion, shellPitfalls, emptyRun } from "../scripts/verify.mjs";
import { project } from "./helpers.mjs";

describe("D35 repeat: timeout is a total budget", () => {
  let p;
  beforeEach(() => { p = project(); p.writeState({ gate: "approved" }); });
  afterEach(() => p.cleanup());
  it("N runs share the budget; the rest count as failed", () => {
    const t0 = Date.now();
    const r = runCriterion(p.state, { id: "D1", hash: "h", command: "sleep 1", repeat: 5 }, { timeoutS: 2 });
    assert.ok(Date.now() - t0 < 4500, "far less than 5 x 2s");
    assert.notEqual(r.exit, 0);
    assert.equal(r.timed_out, true);
    assert.equal(r.runs, 5);
    assert.ok(r.passed < 5);
    assert.match(r.tail, /timeout after \d\/5 runs/);
  });
  it("duration_s is the total, duration_each_s the slowest run", () => {
    const r = runCriterion(p.state, { id: "D1", hash: "h", command: "sleep 0.3", repeat: 3 });
    assert.equal(r.exit, 0);
    assert.ok(r.duration_s >= 0.9, String(r.duration_s));
    assert.ok(r.duration_each_s >= 0.3 && r.duration_each_s < r.duration_s, String(r.duration_each_s));
  });
});

describe("D35 shellPitfalls", () => {
  it("does not flag $?, $$, $! in double quotes", () => {
    for (const c of [`echo "exit=$?"`, `echo "/tmp/x.$$"`, `echo "pid=$!;"`]) assert.deepEqual(shellPitfalls(c), [], c);
  });
  it("still flags $#, $0-$9, $@, $*, $-", () => {
    for (const c of [`sed "s/a$#b/x/"`, `echo "a$1b"`, `echo "x$0y"`, `echo "a$@b"`, `echo "a$*b"`, `echo "a$-b"`]) assert.equal(shellPitfalls(c).length, 1, c);
  });
});

describe("D35 emptyRun spec reporter", () => {
  it("ℹ tests 0 is empty", () => assert.match(emptyRun("ℹ tests 0\nℹ pass 0\n"), /tests 0/));
  it("ℹ pass 0 with ℹ skipped N is empty", () => assert.match(emptyRun("ℹ tests 3\nℹ pass 0\nℹ skipped 3\n"), /all 3 skipped/));
  it("any ℹ pass count is not empty", () => {
    assert.equal(emptyRun("ℹ tests 3\nℹ pass 2\nℹ skipped 1\n"), null);
    assert.equal(emptyRun("ℹ tests 1\nℹ pass 1\nℹ fail 0\nℹ skipped 0\n"), null);
  });
  it("is anchored: prose mentioning it is not a summary", () => assert.equal(emptyRun("see: ℹ tests 0 in docs\n"), null));
});
