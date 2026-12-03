/** D7: files under the state dir, vendored skills and test outputs never make a round full. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, beforeEach, describe, it } from "node:test";
import { record, scope } from "../scripts/verification.mjs";
import { project } from "./helpers.mjs";

let q;
const ago = (s) => new Date(Date.now() - s * 1000);
const touch = (rel, when = new Date()) => { q.write(rel, "x\n"); fs.utimesSync(path.join(q.root, rel), when, when); };

beforeEach(() => {
  q = project();
  q.writeState({ phase: "verification" });
  fs.writeFileSync(path.join(q.state, "LOG.md"), "# Log\n");
  fs.writeFileSync(path.join(q.state, "DONE.md"), "# Done criteria\n\n## Task-specific\n" +
    "- [x] D1 — dashboard | verify: `node -e 0` | files: src/dashboard/** | attempts: 0\n\n## Independent verification\n");
  touch("src/dashboard/a.ts", ago(3600));
  spawnSync("git", ["init", "-q"], { cwd: q.root });
  spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "base"], { cwd: q.root });
  assert.ok(record(q.state, "- D1: PASSED — ok\n\n## Final verdict\nAPPROVED\n").ok);
  const f = path.join(q.state, "verification", "rounds.jsonl");
  fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace(/"at":"[^"]+"/, `"at":"${ago(600).toISOString()}"`));
});
afterEach(() => q.cleanup());

describe("scope ignores generated and vendored paths", () => {
  it("test outputs, vendored skills and the state dir do not make the round full", () => {
    for (const f of ["test-results/x.html", "coverage/lcov.info", "playwright-report/i.html", ".agents/skills/a.md",
      ".claude/skills/b.md", ".codex/skills/c.md", ".gemini/skills/d.md"]) touch(f);
    fs.writeFileSync(path.join(q.state, "NOTES.md"), "n\n");
    const s = scope(q.state);
    assert.equal(s.full, false, s.why);
    assert.deepEqual(s.judge, []);
    assert.deepEqual(s.changed, []);
  });
  it("a new source file outside every files: glob still makes it full", () => {
    touch("test-results/x.html");
    touch("src/novo.js");
    const s = scope(q.state);
    assert.equal(s.full, true);
    assert.match(s.why, /src\/novo\.js/);
    assert.doesNotMatch(s.why, /test-results/);
  });
});
