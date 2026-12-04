/** verification.mjs scope: a criterion left without verdict (INCOMPLETE round, `missing`) is judged next, never carried (R56 / D73). */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, beforeEach, describe, it } from "node:test";
import { record, scope } from "../scripts/verification.mjs";
import { project } from "./helpers.mjs";

let q;
const ago = (s) => new Date(Date.now() - s * 1000);
const touch = (rel, when = new Date()) => { q.write(rel, `x${Math.random()}\n`); fs.utimesSync(path.join(q.root, rel), when, when); };
const git = (...a) => spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd: q.root, encoding: "utf8" });
const age = () => {
  const f = path.join(q.state, "verification", "rounds.jsonl");
  fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace(/"at":"[^"]+"/g, `"at":"${ago(600).toISOString()}"`));
};

beforeEach(() => {
  q = project();
  q.writeState({ phase: "verification" });
  fs.writeFileSync(path.join(q.state, "LOG.md"), "# Log\n");
  fs.writeFileSync(path.join(q.state, "DONE.md"), "# Done criteria\n\n## Task-specific\n" +
    "- [x] D1 — one | verify: `node -e 0` | files: src/one.mjs | attempts: 0\n" +
    "- [x] D2 — two | verify: `node -e 0` | files: docs/two.md | attempts: 0\n\n## Independent verification\n");
  for (const f of ["src/one.mjs", "docs/two.md"]) touch(f, ago(3600));
  spawnSync("git", ["init", "-q"], { cwd: q.root });
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  const head = git("rev-parse", "HEAD").stdout.trim();
  fs.writeFileSync(path.join(q.state, "contract.lock.json"), JSON.stringify({ baseline: { head, before: {} } }));
  assert.ok(record(q.state, "- D1: PASSED — ok\n- D2: PASSED — ok\n\n## Final verdict\nAPPROVED\n").ok);
  age();
});
// the edits predate the round that judged them
const settle = () => { age(); for (const f of ["src/one.mjs", "docs/two.md"]) fs.utimesSync(path.join(q.root, f), ago(900), ago(900)); };
afterEach(() => q.cleanup());

describe("scope: criteria missing from an INCOMPLETE round", () => {
  it("D2 without verdict in round 2 is judged in round 3, not carried", () => {
    touch("src/one.mjs");
    touch("docs/two.md");
    const r = record(q.state, "- D1: PASSED — ok\n\n## Final verdict\nAPPROVED\n");
    assert.ok(r.ok);
    assert.deepEqual(r.missing, ["D2"]);
    settle();
    const s = scope(q.state);
    assert.deepEqual(s.judge.map((j) => j.id), ["D2"], JSON.stringify(s));
    assert.equal(s.judge[0].why, "not judged in round 2");
    assert.ok(!s.carry.some((c) => c.id === "D2"));
    assert.ok(!s.docsOnly);
    assert.deepEqual(s.carry.map((c) => c.id), ["D1"]);
  });
  it("a documentation-only change after the INCOMPLETE round does not make it docsOnly", () => {
    touch("src/one.mjs");
    touch("docs/two.md");
    record(q.state, "- D1: PASSED — ok\n\n## Final verdict\nAPPROVED\n");
    settle();
    touch("docs/two.md");
    const s = scope(q.state);
    assert.ok(!s.docsOnly, JSON.stringify(s));
    assert.deepEqual(s.judge.map((j) => [j.id, j.why]), [["D2", "not judged in round 2"]]);
  });
  it("once a later round judges D2 it is carried again", () => {
    touch("src/one.mjs");
    touch("docs/two.md");
    record(q.state, "- D1: PASSED — ok\n\n## Final verdict\nAPPROVED\n");
    settle();
    assert.ok(record(q.state, "- D2: PASSED — ok\n\n## Final verdict\nAPPROVED\n").ok);
    settle();
    const s = scope(q.state);
    assert.deepEqual(s.judge, []);
    assert.deepEqual(s.carry.map((c) => c.id).sort(), ["D1", "D2"]);
  });
});
