/** verification.mjs scope: a file changed only in commits made after the seal, clean in the tree and built by no step, does not force a full round (R35 / D54). */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, beforeEach, describe, it } from "node:test";
import { record, scope, scopeText } from "../scripts/verification.mjs";
import { project } from "./helpers.mjs";

let q;
const ago = (s) => new Date(Date.now() - s * 1000);
const git = (...a) => {
  const r = spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd: q.root, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};

beforeEach(() => {
  q = project();
  q.writeState({ phase: "verification" });
  fs.writeFileSync(path.join(q.state, "LOG.md"), "# Log\n");
  fs.writeFileSync(path.join(q.state, "DONE.md"), "# Done criteria\n\n## Task-specific\n" +
    "- [x] D1 — dashboard | verify: `node -e 0` | files: src/dashboard/** | attempts: 0\n\n## Independent verification\n");
  q.write("src/dashboard/a.ts", "a\n");
  spawnSync("git", ["init", "-q"], { cwd: q.root });
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  const head = git("rev-parse", "HEAD");
  fs.writeFileSync(path.join(q.state, "contract.lock.json"), JSON.stringify({ baseline: { head, before: {} } }));
  assert.ok(record(q.state, "- D1: PASSED — ok\n\n## Final verdict\nAPPROVED\n").ok);
  const f = path.join(q.state, "verification", "rounds.jsonl");
  fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace(/"at":"[^"]+"/, `"at":"${ago(600).toISOString()}"`));
});
afterEach(() => q.cleanup());

describe("scope: commits outside the run", () => {
  it("a later commit on a clean, unbuilt file is noted, not judged", () => {
    q.write("outro.txt", "x\n");
    git("add", "outro.txt");
    git("commit", "-q", "-m", "someone else");
    const s = scope(q.state);
    assert.equal(s.full, false, s.why);
    assert.deepEqual(s.outside, ["outro.txt"]);
    assert.match(scopeText(s).join("\n"), /committed outside the run/);
  });
  it("the same file with an uncommitted change still forces a full round", () => {
    q.write("outro.txt", "x\n");
    git("add", "outro.txt");
    git("commit", "-q", "-m", "someone else");
    q.write("outro.txt", "y\n");
    const s = scope(q.state);
    assert.equal(s.full, true);
    assert.match(s.why, /outro\.txt/);
  });
});
