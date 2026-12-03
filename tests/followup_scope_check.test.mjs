/** guard.mjs scope: "no file outside the scope changed" that ignores what was already dirty at the seal (R21 / D33). */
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
const scope = (...allowed) => {
  const r = spawnSync("node", [GUARD, "scope", p.state, ...allowed], { cwd: p.root, encoding: "utf8" });
  return { code: r.status, out: r.stdout + r.stderr };
};

beforeEach(() => {
  p = project();
  p.writeState({ gate: "approved" });
  fs.writeFileSync(path.join(p.state, "DONE.md"), "# Done criteria\n\n## Task-specific\n- [ ] D1 (R1) — x | verify: `node check.js` exits 0 | attempts: 0\n");
  p.write(".longrun/REQUEST.md", "# Request\n\nFix it.\n");
  p.write("src/a.js", "1\n");
  p.write("notes.txt", "n\n");
  git("init", "-q");
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  p.write(".agents/skills/x/SKILL.md", "tool init\n"); // untracked directory present at the seal
  p.write("skills-lock.json", "{}\n");
  p.write("notes.txt", "dirty before seal\n"); // modified tracked file present at the seal
  guard.seal(p.state);
});
afterEach(() => { p?.cleanup(); p = null; });

describe("guard scope", () => {
  it("pre-existing untracked/dirty paths with the same content are ignored", () => {
    p.write("src/new.js", "2\n");
    const r = scope("src/");
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /scope: 1 changed file\(s\), all inside src\//);
  });

  it("a file created after the seal outside the allowed paths -> exit 1 and listed", () => {
    p.write("stray.txt", "x\n");
    const r = scope("src/");
    assert.equal(r.code, 1);
    assert.match(r.out, /stray\.txt/);
    assert.doesNotMatch(r.out, /skills-lock|\.agents/);
  });

  it("a file created after the seal inside the allowed paths -> exit 0; globs work", () => {
    p.write("src/deep/b.js", "2\n");
    assert.equal(scope("src/").code, 0);
    assert.equal(scope("src/**/*.js").code, 0);
    assert.equal(scope("lib/**").code, 1);
  });

  it("a pre-existing file modified after the seal counts", () => {
    p.write("skills-lock.json", '{"changed":1}\n');
    p.write(".agents/skills/x/SKILL.md", "edited\n");
    const r = scope("src/");
    assert.equal(r.code, 1);
    assert.match(r.out, /skills-lock\.json/);
    assert.match(r.out, /\.agents\/skills\/x\/SKILL\.md/);
    assert.equal(scope("src/", "skills-lock.json", ".agents/").code, 0);
  });

  it("the run's state dir is ignored", () => {
    p.write(".longrun/NEW.md", "log\n");
    fs.appendFileSync(path.join(p.state, "LOG.md"), "more\n");
    const r = scope("src/");
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /0 changed file\(s\)/);
  });

  it("an old seal without the pre-existing list: note, and every change counts", () => {
    const f = path.join(p.state, "contract.lock.json");
    const lock = JSON.parse(fs.readFileSync(f, "utf8"));
    delete lock.baseline.preexisting;
    fs.writeFileSync(f, JSON.stringify(lock));
    const r = scope("src/");
    assert.equal(r.code, 1);
    assert.match(r.out, /seal has no pre-existing list — counting every change/);
    assert.match(r.out, /skills-lock\.json/);
  });

  it("ack --all-protected runs check once", () => {
    p.write("src/a.js", "changed\n");
    p.write("tests/t.test.js", "x\n");
    guard.seal(p.state, { force: true, reason: "test" });
    p.write("tests/t.test.js", "y\n");
    const before = guard.stats.checks;
    const out = console.log;
    console.log = () => {};
    let code;
    try { code = guard.main(["ack", p.state, "--all-protected", "--reason", "r"]); } finally { console.log = out; }
    assert.equal(code, 0);
    assert.equal(guard.stats.checks - before, 1);
  });

  it("non-ASCII names: unchanged pre-existing ignored, new one inside src/ is inside", () => {
    p.write("pré.txt", "a\n");
    guard.seal(p.state, { force: true, reason: "test" });
    p.write("src/ção.js", "x\n");
    const r = scope("src/");
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /1 changed file\(s\)/);
  });

  it("a plain prefix is a directory boundary", () => {
    p.write("scripts-old/x", "x\n");
    assert.equal(scope("scripts").code, 1);
    p.write("scripts/y", "y\n");
    assert.equal(scope("scripts", "scripts-old/").code, 0);
    fs.rmSync(path.join(p.root, "scripts-old"), { recursive: true });
    assert.equal(scope("scripts").code, 0);
  });

  it("a pre-existing untracked file deleted after the seal counts", () => {
    fs.rmSync(path.join(p.root, "skills-lock.json"));
    const r = scope("src/");
    assert.equal(r.code, 1);
    assert.match(r.out, /skills-lock\.json/);
  });
});
