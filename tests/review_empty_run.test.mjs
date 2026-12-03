/** D22: emptyRun looks at summary lines only, never at test names, and yields to any pass count. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { describe, it } from "node:test";
import { emptyRun } from "../scripts/verify.mjs";

describe("emptyRun anchoring (D22)", () => {
  it("the real output of tests/verify_empty.test.mjs (its names mention 'no tests ran') is not empty", () => {
    const r = spawnSync(process.execPath, ["--test", "tests/verify_empty.test.mjs"], { encoding: "utf8", cwd: new URL("..", import.meta.url).pathname, env: Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("NODE_TEST"))) });
    const out = `${r.stdout}${r.stderr}`;
    assert.match(out, /no tests ran/);
    assert.equal(emptyRun(out), null);
    assert.equal(emptyRun(`# Subtest: pytest: no tests ran, collected 0 items\nok 1 - pytest: no tests ran\n# tests 3\n# pass 3\n`), null);
  });
  it("a jest monorepo where one package finds no tests but others pass", () => {
    const out = "packages/a: No tests found, exiting with code 0\npackages/b: PASS\nTests:       4 passed, 4 total\n";
    assert.equal(emptyRun(out), null);
    assert.equal(emptyRun("No tests found, exiting with code 0\nTests: 4 passed, 4 total\n"), null);
  });
  it("test names alone never trigger it", () => {
    assert.equal(emptyRun("    ok 1 - No tests found, exiting with code 1\nnot ok 2 - 0 passing\n"), null);
  });
  it("the real summaries are still detected", () => {
    assert.match(emptyRun("============ no tests ran in 0.01s ============"), /no tests ran/);
    assert.match(emptyRun("collected 0 items\n"), /collected 0 items/);
    assert.match(emptyRun("=== 3 skipped in 0.02s ==="), /skipped/);
    assert.match(emptyRun("No test files found, exiting with code 1"), /vitest/);
    assert.match(emptyRun("No tests found, exiting with code 1"), /jest/);
    assert.match(emptyRun("\n  0 passing (2ms)\n"), /mocha/);
    assert.match(emptyRun("# tests 0\n# pass 0\n"), /# tests 0/);
    assert.match(emptyRun("# tests 2\n# pass 0\n# skipped 2\n"), /skipped/);
  });
});
