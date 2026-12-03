import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import * as guard from "../scripts/guard.mjs";
import { project } from "./helpers.mjs";

let p;
const GUARD = path.resolve("scripts/guard.mjs");
const git = (...args) => {
  const r = spawnSync("git", args, { cwd: p.root, encoding: "utf8",
    env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
  assert.equal(r.status, 0, r.stderr);
};
const log = () => p.read(".longrun/LOG.md");
const count = (s, re) => (s.match(re) || []).length;

beforeEach(() => {
  p = project();
  p.writeState({ gate: "approved" });
  fs.writeFileSync(path.join(p.state, "DONE.md"), "# Done criteria\n\n## Task-specific\n- [ ] D1 (R1) — x | verify: `node check.js` exits 0 | attempts: 0\n");
  p.write(".longrun/REQUEST.md", "# Request\n\nFix it.\n");
  p.write("check.js", "process.exit(0);\n");
  p.write("tests/a.test.js", "test('a', () => {});\n");
  p.write("tests/b.test.js", "test('b', () => {});\n");
  git("init", "-q");
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  guard.seal(p.state);
  p.write("tests/a.test.js", "// changed a\n");
  p.write("tests/b.test.js", "// changed b\n");
});
afterEach(() => { p?.cleanup(); p = null; });

describe("guard ack in batch", () => {
  it("two ids -> one log entry listing both", () => {
    const r = guard.ackMany(p.state, ["protected:tests/a.test.js", "protected:tests/b.test.js"], "R1 changed");
    assert.equal(r.ok, true);
    assert.equal(guard.check(p.state).blocking, 0);
    assert.equal(count(log(), /integrity ack/g), 1);
    assert.match(log(), /integrity ack: 2 findings/);
    assert.match(log(), /- protected:tests\/a\.test\.js/);
    assert.match(log(), /- protected:tests\/b\.test\.js/);
    assert.match(log(), /Reason: R1 changed/);
  });

  it("--all-protected acks every protected finding (CLI)", () => {
    const r = spawnSync("node", [GUARD, "ack", p.state, "--all-protected", "--reason", "all moved"], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(guard.check(p.state).blocking, 0);
    assert.equal(count(log(), /integrity ack/g), 1);
  });

  it("CLI: dir optional, several ids", () => {
    const r = spawnSync("node", [GUARD, "ack", "protected:tests/a.test.js", "protected:tests/b.test.js", "--reason", "x"],
      { encoding: "utf8", cwd: p.root });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(guard.check(p.state).blocking, 0);
  });

  it("one invalid id -> nothing written", () => {
    const before = log();
    const r = guard.ackMany(p.state, ["protected:tests/a.test.js", "protected:nope"], "x");
    assert.equal(r.ok, false);
    assert.match(r.error, /protected:nope/);
    assert.equal(guard.check(p.state).blocking, 2);
    assert.equal(log(), before);
  });

  it("single id keeps the single-entry title", () => {
    assert.equal(guard.ackMany(p.state, ["protected:tests/a.test.js"], "x").ok, true);
    assert.match(log(), /integrity ack: protected:tests\/a\.test\.js/);
    assert.doesNotMatch(log(), /findings/);
  });

  it("--all-protected skips findings already acked and keeps their reason", () => {
    assert.equal(guard.ack(p.state, "protected:tests/a.test.js", "reason A").ok, true);
    const r = spawnSync("node", [GUARD, "ack", p.state, "--all-protected", "--reason", "reason B"], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    const v = guard.check(p.state).violations;
    assert.equal(v.find((x) => x.id === "protected:tests/a.test.js").acked.reason, "reason A");
    assert.equal(v.find((x) => x.id === "protected:tests/b.test.js").acked.reason, "reason B");
    const last = log().split("integrity ack").pop();
    assert.match(last, /protected:tests\/b\.test\.js/); // a single new id: single-entry title
    assert.doesNotMatch(last, /tests\/a\.test\.js/);
    // nothing left: exit 0, nothing written
    const before = log();
    const r2 = spawnSync("node", [GUARD, "ack", p.state, "--all-protected", "--reason", "C"], { encoding: "utf8" });
    assert.equal(r2.status, 0);
    assert.match(r2.stdout, /nothing to acknowledge/);
    assert.equal(log(), before);
  });
});
