/** A command that exits 0 without running a single test is a FAIL, with the reason (D3). */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { emptyRun, runCriterion } from "../scripts/verify.mjs";
import { project } from "./helpers.mjs";

describe("emptyRun", () => {
  it("pytest: no tests ran, collected 0 items, only skipped/deselected", () => {
    assert.match(emptyRun("============ no tests ran in 0.01s ============"), /no tests ran/);
    assert.ok(emptyRun("collected 0 items\n"));
    assert.ok(emptyRun("=== 3 skipped in 0.02s ==="));
    assert.ok(emptyRun("=== 2 skipped, 1 deselected in 0.02s ==="));
    assert.ok(emptyRun("=== 4 deselected in 0.02s ==="));
  });
  it("vitest, jest, mocha", () => {
    assert.match(emptyRun("No test files found, exiting with code 1"), /No test files found/);
    assert.match(emptyRun("No tests found, exiting with code 1"), /No tests found/);
    assert.ok(emptyRun("\n  0 passing (2ms)\n"));
  });
  it("node --test: zero tests, or zero passes with skips", () => {
    assert.ok(emptyRun("# tests 0\n# pass 0\n# fail 0\n# skipped 0\n"));
    assert.ok(emptyRun("# tests 2\n# pass 0\n# fail 0\n# skipped 2\n"));
  });
  it("normal runs, even with skips, and unknown output are untouched", () => {
    assert.equal(emptyRun("=== 3 passed, 2 skipped in 0.1s ==="), null);
    assert.equal(emptyRun("# tests 5\n# pass 3\n# fail 0\n# skipped 2\n"), null);
    // review D22: any real pass count means tests ran (the old assertion expected "# tests 0" to win over "# pass 3")
    assert.equal(emptyRun("# tests 0\n# pass 0\n# fail 0\n# skipped 0\n# tests 3\n# pass 3\n"), null);
    assert.equal(emptyRun("10 passing (2ms)\n"), null);
    assert.equal(emptyRun(""), null);
    assert.equal(emptyRun("ok\n"), null);
  });
});

describe("runCriterion", () => {
  let p;
  beforeEach(() => { p = project(); p.writeState({ gate: "approved" }); });
  afterEach(() => p.cleanup());
  const crit = (command) => ({ id: "D1", hash: "h", command });
  it("exit 0 with only skipped tests is recorded as FAIL with the reason", () => {
    const r = runCriterion(p.state, crit("echo '1 skipped in 0.1s'"));
    assert.equal(r.exit, 1);
    assert.equal(r.exit_raw, 0);
    assert.match(r.empty_run, /skipped/);
  });
  it("passed + skipped stays PASS; a plain command is unaffected", () => {
    const a = runCriterion(p.state, crit("echo '3 passed, 2 skipped in 0.1s'"));
    assert.equal(a.exit, 0);
    assert.equal(a.empty_run, undefined);
    assert.equal(runCriterion(p.state, crit("true")).exit, 0);
  });
});
