/** verification.mjs scope: after an APPROVED regular round, a docs-only change re-runs command criteria, no verifier round (R48 / D67). */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, beforeEach, describe, it } from "node:test";
import { record, scope, scopeText } from "../scripts/verification.mjs";
import { check } from "../scripts/guard.mjs";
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
    "- [x] D1 — guide | verify: `node -e 0` | files: docs/guide.md | attempts: 0\n" +
    "- [x] D2 — manual doc | verify: open docs/manual.md and read it | files: docs/manual.md | attempts: 0\n" +
    "- [x] D3 — code | verify: `node -e 0` | files: src/a.mjs | attempts: 0\n\n## Independent verification\n");
  for (const f of ["docs/guide.md", "docs/manual.md", "src/a.mjs"]) touch(f, ago(3600));
  spawnSync("git", ["init", "-q"], { cwd: q.root });
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  const head = git("rev-parse", "HEAD").stdout.trim();
  fs.writeFileSync(path.join(q.state, "contract.lock.json"), JSON.stringify({ baseline: { head, before: {} } }));
  assert.ok(record(q.state, "- D1: PASSED — ok\n- D2: PASSED — ok\n- D3: PASSED — ok\n\n## Final verdict\nAPPROVED\n").ok);
  age();
});
afterEach(() => q.cleanup());

describe("scope: documentation-only change", () => {
  it("a .md owning command criteria: no round, re-run them with verify.mjs", () => {
    touch("docs/guide.md");
    const s = scope(q.state);
    assert.equal(s.full, false, s.why);
    assert.equal(s.docsOnly, true);
    assert.deepEqual(s.judge, []);
    assert.deepEqual(s.rerun, ["D1"]);
    const t = scopeText(s).join("\n");
    assert.match(t, /only documentation changed/);
    assert.match(t, /verify\.mjs <state_dir> D1/);
    assert.doesNotMatch(t, /judges/);
  });
  it("guard.check has no unreviewed finding after verify.mjs re-runs the ids", () => {
    touch("docs/guide.md");
    const r = spawnSync(process.execPath, [path.resolve("scripts/verify.mjs"), q.state, "D1"], { cwd: q.root, encoding: "utf8" });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const kinds = check(q.state).violations.map((v) => v.kind);
    assert.ok(!kinds.includes("unreviewed"), kinds.join(","));
  });
  it("a .mjs change still asks for a round", () => {
    touch("src/a.mjs");
    const s = scope(q.state);
    assert.ok(!s.docsOnly);
    assert.deepEqual(s.judge.map((j) => j.id), ["D3"]);
  });
  it("a .md owned by a manual criterion still asks for a round", () => {
    touch("docs/manual.md");
    const s = scope(q.state);
    assert.ok(!s.docsOnly);
    assert.deepEqual(s.judge.map((j) => j.id), ["D2"]);
  });
  it("docs plus code together still ask for a round", () => {
    touch("docs/guide.md");
    touch("src/a.mjs");
    assert.ok(!scope(q.state).docsOnly);
  });
  it("after a REJECTED round it still asks for a round", () => {
    fs.rmSync(path.join(q.state, "verification"), { recursive: true });
    assert.ok(record(q.state, "- D1: PASSED — ok\n- D2: PASSED — ok\n- D3: FAILED — bad\n\n## Final verdict\nREJECTED\n").ok);
    age();
    touch("docs/guide.md");
    const s = scope(q.state);
    assert.ok(!s.docsOnly);
    assert.ok(s.judge.some((j) => j.id === "D1"));
  });
});
