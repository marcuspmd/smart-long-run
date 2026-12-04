/** guard.mjs scope: commits made after the seal are listed in a note; --from <rev> changes the comparison base (R29 / D45). */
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
    env: { ...process.env, GIT_AUTHOR_NAME: "Ana Dev", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "Ana Dev", GIT_COMMITTER_EMAIL: "t@t" } });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
const scope = (...args) => {
  const r = spawnSync("node", [GUARD, "scope", p.state, ...args], { cwd: p.root, encoding: "utf8" });
  return { code: r.status, out: r.stdout + r.stderr };
};

beforeEach(() => {
  p = project();
  p.writeState({ gate: "approved" });
  fs.writeFileSync(path.join(p.state, "DONE.md"), "# Done criteria\n\n## Task-specific\n- [ ] D1 (R1) — x | verify: `node check.js` exits 0 | attempts: 0\n");
  p.write(".longrun/REQUEST.md", "# Request\n\nFix it.\n");
  p.write("src/a.js", "1\n");
  git("init", "-q");
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  guard.seal(p.state);
  p.write("stray.txt", "x\n");
  git("add", "stray.txt");
  git("commit", "-q", "-m", "after seal");
});
afterEach(() => { p?.cleanup(); p = null; });

describe("guard scope after commits", () => {
  it("a file committed after the seal counts and a note lists the commit (sha + author)", () => {
    const sha = git("rev-parse", "--short=7", "HEAD");
    const r = scope("src/");
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /stray\.txt/);
    assert.match(r.out, /1 commit\(s\) after the seal count as changes/);
    assert.ok(r.out.includes(`${sha} Ana Dev`), r.out);
    assert.match(r.out, /--from <rev>/);
  });

  it("--from HEAD does not count the commit", () => {
    const r = scope("src/", "--from", "HEAD");
    assert.equal(r.code, 0, r.out);
    assert.doesNotMatch(r.out, /stray\.txt/);
    assert.match(r.out, /comparing from HEAD, not the seal/);
  });
});
