/** verify.mjs reuses a pass when the project's files are the same — never for repeat:, --fresh or a regular round's verifier. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { treeFingerprint, verify } from "../scripts/verify.mjs";
import { project } from "./helpers.mjs";

let p;
const git = (...a) => spawnSync("git", a, { cwd: p.root, encoding: "utf8",
  env: { ...process.env, GIT_AUTHOR_NAME: "a", GIT_AUTHOR_EMAIL: "a@a", GIT_COMMITTER_NAME: "a", GIT_COMMITTER_EMAIL: "a@a" } });
const runs = () => (fs.existsSync(path.join(p.state, "runs.txt")) ? fs.readFileSync(path.join(p.state, "runs.txt"), "utf8").trim().split("\n").length : 0);
const COUNT = "echo x >> .longrun/runs.txt";
const done = (extra = "") => fs.writeFileSync(path.join(p.state, "DONE.md"),
  `# Done criteria\n\n- [ ] D1 (R1) — works | verify: \`${COUNT}\` exits 0${extra} | attempts: 0\n`);

beforeEach(() => {
  p = project();
  p.writeState({ gate: "approved" });
  git("init", "-q");
  p.write("src/a.js", "export const a = 1;\n");
  git("add", "src");
  git("commit", "-q", "-m", "base");
  done();
});
afterEach(() => p.cleanup());

describe("treeFingerprint", () => {
  it("changes with a tracked edit or a new untracked file, not with the state dir", () => {
    const a = treeFingerprint(p.root, p.state);
    assert.ok(a);
    fs.writeFileSync(path.join(p.state, "noise.txt"), "x");
    assert.equal(treeFingerprint(p.root, p.state), a, ".longrun/ is not an input");
    p.write("src/a.js", "export const a = 2;\n");
    const b = treeFingerprint(p.root, p.state);
    assert.notEqual(b, a);
    p.write("src/new.js", "1");
    assert.notEqual(treeFingerprint(p.root, p.state), b);
  });

  it("is null outside git", () => {
    fs.rmSync(path.join(p.root, ".git"), { recursive: true, force: true });
    assert.equal(treeFingerprint(p.root, p.state), null);
  });
});

describe("verify cache", () => {
  it("a pass on the same files is reused, without running the command or writing a record", () => {
    const first = verify(p.state);
    assert.equal(first.results[0].record.exit, 0);
    assert.ok(first.results[0].record.tree);
    const again = verify(p.state);
    assert.equal(again.results[0].cached, true);
    assert.equal(runs(), 1);
    const records = fs.readFileSync(path.join(p.state, "evidence.jsonl"), "utf8").trim().split("\n");
    assert.equal(records.length, 1);
  });

  it("an edit runs it again", () => {
    verify(p.state);
    p.write("src/a.js", "export const a = 3;\n");
    assert.equal(verify(p.state).results[0].cached, undefined);
    assert.equal(runs(), 2);
  });

  it("a failure is never reused", () => {
    fs.writeFileSync(path.join(p.state, "DONE.md"), `# Done criteria\n\n- [ ] D1 (R1) — x | verify: \`${COUNT}; false\` exits 0 | attempts: 0\n`);
    verify(p.state);
    verify(p.state);
    assert.equal(runs(), 2);
  });

  it("--fresh, repeat: and verification.cache: false always run", () => {
    verify(p.state);
    verify(p.state, [], { fresh: true });
    assert.equal(runs(), 2);
    p.write(".ai/long-run.yml", "verification:\n  cache: false\n");
    git("add", ".ai"); git("commit", "-q", "-m", "cfg");
    verify(p.state);
    verify(p.state);
    assert.equal(runs(), 4);
    fs.rmSync(path.join(p.root, ".ai"), { recursive: true });
    git("add", "-A"); git("commit", "-q", "-m", "nocfg");
    done(" | repeat: 2");
    verify(p.state);
    verify(p.state);
    assert.equal(runs(), 8, "repeat: 2 runs twice each time");
  });

  it("the verifier of a regular round runs fresh; an early round's verifier may reuse", () => {
    verify(p.state);
    fs.mkdirSync(path.join(p.state, "verification"), { recursive: true });
    const pending = (early) => fs.writeFileSync(path.join(p.state, "verification", "pending.json"),
      JSON.stringify({ started: new Date().toISOString(), early }));
    pending(true);
    assert.equal(verify(p.state, [], { by: "verifier" }).results[0].cached, true);
    pending(false);
    assert.equal(verify(p.state, [], { by: "verifier" }).results[0].cached, undefined);
    assert.equal(runs(), 2);
  });
});
