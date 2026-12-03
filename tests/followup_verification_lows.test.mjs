/** D34: same-minute rounds around a reopen, and TOOLING paths at any depth. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, beforeEach, describe, it } from "node:test";
import { budgetLines, record, roundsSinceReopen, scope, sinceReopen } from "../scripts/verification.mjs";
import { project } from "./helpers.mjs";

let q;
const ago = (s) => new Date(Date.now() - s * 1000);
const touch = (rel, when = new Date()) => { q.write(rel, "x\n"); fs.utimesSync(path.join(q.root, rel), when, when); };
const OK = "- D1: PASSED — ok\n\n## Final verdict\nAPPROVED\n";
const log = () => fs.readFileSync(path.join(q.state, "LOG.md"), "utf8");
const reopen = () => fs.appendFileSync(path.join(q.state, "LOG.md"), "\n## 2026-12-03 10:00 — follow-up 1 — reopened\n- x\n");

beforeEach(() => {
  q = project();
  q.writeState({ phase: "verification" });
  fs.writeFileSync(path.join(q.state, "LOG.md"), "# Log\n");
  fs.writeFileSync(path.join(q.state, "DONE.md"), "# Done criteria\n\n## Task-specific\n" +
    "- [x] D1 — dashboard | verify: `node -e 0` | files: src/dashboard/** | attempts: 0\n\n## Independent verification\n");
});
afterEach(() => q.cleanup());

describe("sinceReopen by LOG order", () => {
  it("a round logged before the reopen in the same minute does not count", () => {
    record(q.state, OK); // round 1, logged before the reopen
    reopen();
    // force the same minute: the round's `at` is after the reopen title's minute start
    const f = path.join(q.state, "verification", "rounds.jsonl");
    fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace(/"at":"[^"]+"/, `"at":"2026-12-03T10:00:30-03:00"`));
    const rounds = fs.readFileSync(f, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.equal(sinceReopen(q.state).n, 1);
    assert.equal(roundsSinceReopen(q.state, rounds).length, 0);
  });
  it("a round logged after the reopen counts, even in the same minute", () => {
    reopen();
    record(q.state, OK);
    const f = path.join(q.state, "verification", "rounds.jsonl");
    fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace(/"at":"[^"]+"/, `"at":"2026-12-03T10:00:05-03:00"`));
    const rounds = fs.readFileSync(f, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.equal(roundsSinceReopen(q.state, rounds).length, 1);
    assert.match(budgetLines(q.state, rounds[0]).join("\n"), /regular round 1\/5 since follow-up 1/);
  });
});

describe("TOOLING at any depth", () => {
  beforeEach(() => {
    touch("src/dashboard/a.ts", ago(3600));
    spawnSync("git", ["init", "-q"], { cwd: q.root });
    spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "base"], { cwd: q.root });
    record(q.state, OK);
    const f = path.join(q.state, "verification", "rounds.jsonl");
    fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace(/"at":"[^"]+"/, `"at":"${ago(600).toISOString()}"`));
  });
  it("nested coverage / test-results / playwright-report do not make the round full", () => {
    for (const f of ["packages/a/coverage/x.json", "apps/web/test-results/y.xml", "a/b/playwright-report/i.html"]) touch(f);
    const s = scope(q.state);
    assert.equal(s.full, false, s.why);
    assert.deepEqual(s.changed, []);
  });
  it("src/coverage.js still counts", () => {
    touch("src/coverage.js");
    assert.equal(scope(q.state).full, true);
  });
});
