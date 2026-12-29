/** Mechanical integrity: what the agent's own "[x]" cannot vouch for. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import * as guard from "../scripts/guard.mjs";
import { parseDone, verifyCommand } from "../scripts/state.mjs";
import { verify } from "../scripts/verify.mjs";
import { project } from "./helpers.mjs";

let p;
const DONE = `# Done criteria

## Task-specific
- [ ] D1 (R1) — parser handles quoted separators | verify: \`node check.js\` exits 0 | attempts: 0
- [ ] D2 (provisional) (R2) — last installment differs by a few cents | verify: \`node check.js\` | attempts: 0
- [ ] D3 (R3) — README explains usage | verify: open README.md and run the example | attempts: 0
`;
const git = (...args) => {
  const r = spawnSync("git", args, { cwd: p.root, encoding: "utf8",
    env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
  assert.equal(r.status, 0, r.stderr);
};
const done = (text) => fs.writeFileSync(path.join(p.state, "DONE.md"), text);
const ids = () => guard.check(p.state).violations.map((v) => v.id).sort();

function setup({ repo = true } = {}) {
  p = project();
  p.writeState({ gate: "approved" });
  done(DONE);
  p.write(".longrun/REQUEST.md", "# Request\n\nFix the parser. Do not touch the tests.\n");
  p.write("check.js", "process.exit(0);\n");
  p.write("src/parser.js", "module.exports = 1;\n");
  p.write("tests/parser.test.js", "test('quoted', () => { expect(parse('a;\"b;c\"')).toEqual(['a', 'b;c']); });\n");
  p.write("tests/other.test.js", "test('x', () => {});\n");
  if (repo) {
    git("init", "-q");
    git("add", "-A");
    git("commit", "-q", "-m", "base");
  }
}
afterEach(() => {
  p?.cleanup();
  p = null;
});

describe("verify: field", () => {
  it("a leading backticked command is machine-checkable; anything else is manual", () => {
    assert.equal(verifyCommand("`npm test -- parcela`"), "npm test -- parcela");
    assert.equal(verifyCommand("`npm run lint` exits 0"), "npm run lint");
    assert.equal(verifyCommand("`cat a | grep -c b`"), "cat a | grep -c b");
    assert.equal(verifyCommand("open README.md and run the example"), null);
    assert.equal(verifyCommand("open `README.md` and read the usage section"), null); // a file name, not a command
    assert.equal(verifyCommand(""), null);
  });
  it("parseDone keeps the verify text apart from attempts and from pipes in it", () => {
    setup();
    done("- [!] D7 (R1) — a | b stays text | verify: `cat x | wc -l` prints 3 | attempts: 2\n");
    const [c] = parseDone(p.state);
    assert.deepEqual([c.id, c.status, c.attempts, c.text, c.verify, c.command],
      ["D7", "failed", 2, "(R1) — a | b stays text", "`cat x | wc -l` prints 3", "cat x | wc -l"]);
  });
});

describe("guard (git project)", () => {
  beforeEach(() => setup());

  it("seals once: criteria, request and the commit of the gate", () => {
    assert.equal(guard.check(p.state).sealed, false);
    assert.equal(guard.autoSeal(p.state), true);
    assert.equal(guard.autoSeal(p.state), false);
    const lock = guard.readLock(p.state);
    assert.deepEqual(Object.keys(lock.criteria), ["D1", "D2", "D3"]);
    assert.equal(lock.baseline.kind, "git");
    assert.deepEqual(ids(), []);
    assert.equal(guard.check(p.state).blocking, 0);
  });

  it("does not seal before the gate", () => {
    p.writeState({ gate: "pending" });
    assert.equal(guard.autoSeal(p.state), false);
  });

  it("a pre-existing test that was modified or deleted is reported; a new test and source changes are not", () => {
    guard.seal(p.state);
    p.write("src/parser.js", "module.exports = 2;\n");
    p.write("tests/new.test.js", "test('more', () => {});\n");
    assert.deepEqual(ids(), []);
    p.write("tests/parser.test.js", "test('quoted', () => { expect(true).toBe(true); });\n"); // "made it pass"
    fs.rmSync(path.join(p.root, "tests/other.test.js"));
    assert.deepEqual(ids(), ["protected:tests/other.test.js", "protected:tests/parser.test.js"]);
    git("add", "-A");
    git("commit", "-q", "-m", "wip"); // committing does not hide it: the comparison is with the gate
    assert.deepEqual(ids(), ["protected:tests/other.test.js", "protected:tests/parser.test.js"]);
  });

  it("a test file that was already dirty at the gate is only reported when it changes again", () => {
    p.write("tests/parser.test.js", "// the user's uncommitted edit\n");
    guard.seal(p.state);
    assert.deepEqual(ids(), []);
    p.write("tests/parser.test.js", "// edited once more\n");
    assert.deepEqual(ids(), ["protected:tests/parser.test.js"]);
  });

  it("a test that was untracked at the gate is remembered too", () => {
    p.write("tests/fresh.test.js", "test('new, not committed yet', () => { expect(1).toBe(1); });\n");
    guard.seal(p.state);
    assert.deepEqual(ids(), []);
    p.write("tests/fresh.test.js", "test.skip('new, not committed yet', () => {});\n");
    assert.deepEqual(ids(), ["protected:tests/fresh.test.js", "skip:tests/fresh.test.js"]);
    fs.rmSync(path.join(p.root, "tests/fresh.test.js"));
    assert.deepEqual(ids(), ["protected:tests/fresh.test.js"]);
  });

  it("added skip / only markers are reported, in old and new test files", () => {
    guard.seal(p.state);
    p.write("src/util.spec.ts", "describe.skip('later', () => {});\n"); // new, untracked
    fs.appendFileSync(path.join(p.root, "tests/other.test.js"), "it.only('y', () => {});\nxit('z', () => {});\n");
    const v = guard.check(p.state).violations;
    assert.deepEqual(v.map((x) => x.id).sort(), ["protected:tests/other.test.js", "skip:src/util.spec.ts", "skip:tests/other.test.js"]);
    assert.ok(v.find((x) => x.id === "skip:tests/other.test.js").detail.startsWith("2 skip/only marker(s) added"));
  });

  it("a finished run ignores test files changed after it ended (another run's work), until it is resumed", () => {
    guard.seal(p.state);
    p.write("tests/mine.test.js", "it.skip('during the run', () => {});\n");
    const past = new Date(Date.now() - 60_000);
    fs.utimesSync(path.join(p.root, "tests/mine.test.js"), past, past);
    p.writeState({ gate: "approved", status: "DONE" });
    const ended = new Date(Date.now() - 30_000).toISOString();
    fs.writeFileSync(path.join(p.state, "usage.json"), JSON.stringify({ sessions: [], phases: [], ended, ended_at_turn_end: true }));
    p.write("tests/later.test.js", "it.skip('another run, later', () => {});\n");
    fs.appendFileSync(path.join(p.root, "tests/other.test.js"), "it.only('later', () => {});\n");
    const r = guard.check(p.state);
    assert.deepEqual(r.violations.map((v) => v.id), ["skip:tests/mine.test.js"], "what changed before the end still counts");
    assert.ok(r.notes.some((n) => /changed after the run ended.*tests\/later\.test\.js/.test(n) && /tests\/other\.test\.js/.test(n)));
    // the turn has not closed yet (no ended_at_turn_end): everything counts
    fs.writeFileSync(path.join(p.state, "usage.json"), JSON.stringify({ sessions: [], phases: [], ended }));
    assert.deepEqual(ids(), ["protected:tests/other.test.js", "skip:tests/later.test.js", "skip:tests/mine.test.js", "skip:tests/other.test.js"]);
    // resumed: back to IN_PROGRESS, everything counts again
    fs.writeFileSync(path.join(p.state, "usage.json"), JSON.stringify({ sessions: [], phases: [], ended, ended_at_turn_end: true }));
    p.writeState({ gate: "approved", status: "IN_PROGRESS" });
    assert.equal(ids().length, 4);
  });

  it("recognises the skip idioms of the common test runners", () => {
    guard.seal(p.state);
    const samples = { "a_test.go": "func TestA(t *testing.T) { t.Skip(\"later\") }", "test_a.py": "@pytest.mark.skip\ndef test_a(): pass",
      "ATest.java": "@Disabled\nvoid a() {}", "tests/b.rs": "#[ignore]\nfn b() {}", "tests/CTest.php": "$this->markTestSkipped('x');",
      "tests/ok.test.js": "it('really runs', () => { skipLink.click(); });" };
    for (const [f, text] of Object.entries(samples)) p.write(f, text + "\n");
    assert.deepEqual(ids(), ["skip:ATest.java", "skip:a_test.go", "skip:test_a.py", "skip:tests/CTest.php", "skip:tests/b.rs"]);
  });

  it("an approved criterion cannot change or vanish; a provisional one is noted and held until a round judges the new wording", () => {
    guard.seal(p.state);
    done(DONE.replace("handles quoted separators", "handles separators").replace("a few cents", "at most ((1+i)^n − 1)/i cents")
      .replace(/- \[ \] D3.*\n/, ""));
    const r = guard.check(p.state);
    assert.deepEqual(r.violations.map((v) => v.id).sort(), ["corrected_unjudged:D2", "criterion_changed:D1", "criterion_removed:D3"]);
    assert.ok(r.violations.every((v) => v.blocking && !v.ackable));
    assert.ok(r.notes.some((n) => n.includes("provisional criterion corrected: D2")));
    assert.equal(guard.ack(p.state, "criterion_changed:D1", "it reads better").ok, false);
  });

  it("marks, evidence lines and attempts are not the contract", () => {
    guard.seal(p.state);
    done(DONE.replace("- [ ] D1", "- [x] D1").replace("| attempts: 0\n- [ ] D2", "| attempts: 3\n  - evidence: 12 tests passing\n- [!] D2")
      + "- [ ] D4 — added later | verify: by hand | attempts: 0\n");
    const r = guard.check(p.state);
    assert.deepEqual(r.violations.map((v) => v.id), ["unverified:D1"]); // the [x] itself is another matter
    assert.ok(r.notes.some((n) => n.includes("criteria added after the gate: D4")));
  });

  it("REQUEST.md is frozen above ## Addendum", () => {
    guard.seal(p.state);
    fs.appendFileSync(path.join(p.state, "REQUEST.md"), "\n## Addendum 2026-11-16\nAlso accept stdin.\n");
    assert.deepEqual(ids(), []);
    p.write(".longrun/REQUEST.md", "# Request\n\nFix the parser.\n\n## Addendum 2026-11-16\nAlso accept stdin.\n");
    assert.deepEqual(ids(), ["request_changed"]);
  });

  it("ack keeps a test change in the report without blocking; re-sealing is logged", () => {
    guard.seal(p.state);
    p.write("tests/parser.test.js", "// rewritten: R1 changed the separator\n");
    assert.equal(guard.ack(p.state, "protected:tests/parser.test.js", "").ok, false); // a reason is required
    assert.equal(guard.ack(p.state, "protected:nope", "x").ok, false);
    assert.equal(guard.ack(p.state, "protected:tests/parser.test.js", "R1 changed the separator; the old assertion was wrong").ok, true);
    const r = guard.check(p.state);
    assert.equal(r.blocking, 0);
    assert.equal(r.violations[0].acked.reason, "R1 changed the separator; the old assertion was wrong");
    const md = guard.markdown(r);
    assert.ok(md.includes("⚠ `protected:tests/parser.test.js`") && md.includes("acknowledged: R1 changed"));
    assert.ok(p.read(".longrun/LOG.md").includes("integrity ack: protected:tests/parser.test.js"));

    assert.equal(guard.seal(p.state).existing, true); // sealing again changes nothing
    guard.seal(p.state, { force: true, reason: "user approved the new D1 wording" });
    assert.ok(p.read(".longrun/LOG.md").includes("contract RE-SEALED"));
    assert.ok(guard.markdown(guard.check(p.state)).includes("Re-sealed"));
  });

  it("the state folder itself is never treated as project files", () => {
    p.write(".longrun/tests/fixture.test.js", "x\n");
    guard.seal(p.state);
    p.write(".longrun/tests/fixture.test.js", "it.skip('y')\n");
    assert.deepEqual(ids(), []);
  });

  it("integrity.protected_paths replaces the default globs", () => {
    p.write(".ai/long-run.yml", 'integrity:\n  protected_paths:\n    - "fixtures/**"\n');
    p.write("fixtures/golden.json", "{}\n");
    git("add", "-A");
    git("commit", "-q", "-m", "fixtures");
    guard.seal(p.state);
    p.write("fixtures/golden.json", '{"changed":1}\n');
    p.write("tests/parser.test.js", "// not protected under this config\n");
    assert.deepEqual(ids(), ["protected:fixtures/golden.json"]);
  });

  it("CLI: seal, check exit code, ack", () => {
    assert.ok(p.run("guard.mjs", ["seal"]).stdout.includes("contract sealed: 3 criteria, baseline git"));
    assert.equal(p.run("guard.mjs", ["check"]).status, 0);
    p.write("tests/parser.test.js", "// changed\n");
    const r = p.run("guard.mjs", ["check", "--json"]);
    assert.equal(r.status, 3);
    assert.equal(JSON.parse(r.stdout).blocking, 1);
    assert.equal(p.run("guard.mjs", ["ack", "protected:tests/parser.test.js", "--reason", "requirement changed"]).status, 0);
    assert.equal(p.run("guard.mjs", ["check"]).status, 0);
    assert.equal(p.run("guard.mjs", ["seal", "--force"]).status, 2); // a re-seal needs its reason
    assert.ok(p.run("status.mjs").stdout.includes("integrity: 0 blocking, 1 acknowledged"));
  });
});

describe("guard (no git history)", () => {
  beforeEach(() => setup({ repo: false }));

  it("falls back to a hash manifest of the test files", () => {
    guard.seal(p.state);
    const lock = guard.readLock(p.state);
    assert.equal(lock.baseline.kind, "manifest");
    assert.deepEqual(Object.keys(lock.baseline.files), ["tests/other.test.js", "tests/parser.test.js"]);
    p.write("src/parser.js", "module.exports = 3;\n");
    p.write("node_modules/dep/tests/x.test.js", "it.skip('vendored')\n");
    assert.deepEqual(ids(), []);
    p.write("tests/parser.test.js", "it.skip('quoted', () => {});\n");
    fs.rmSync(path.join(p.root, "tests/other.test.js"));
    p.write("tests/extra.test.js", "xit('later', () => {});\n");
    assert.deepEqual(ids(), ["protected:tests/other.test.js", "protected:tests/parser.test.js", "skip:tests/extra.test.js", "skip:tests/parser.test.js"]);
  });
});

describe("verify.mjs and the [x] it backs", () => {
  beforeEach(() => {
    setup();
    guard.seal(p.state);
  });
  const mark = (id) => done(fs.readFileSync(path.join(p.state, "DONE.md"), "utf8").replace(`- [ ] ${id}`, `- [x] ${id}`));

  it("runs the command criteria from the project root and records what happened", () => {
    p.write("check.js", "console.log('cwd ok:', require('fs').existsSync('src/parser.js')); process.exit(0);\n");
    const { results, failed } = verify(p.state);
    assert.equal(failed, 0);
    assert.deepEqual(results.map((r) => [r.id, r.kind]), [["D1", "command"], ["D2", "command"], ["D3", "manual"]]);
    const ev = guard.readEvidence(p.state);
    assert.deepEqual(ev.map((e) => [e.id, e.cmd, e.exit]), [["D1", "node check.js", 0], ["D2", "node check.js", 0]]);
    assert.ok(ev[0].tail.includes("cwd ok: true"));
    assert.ok(!fs.readFileSync(path.join(p.state, "DONE.md"), "utf8").includes("[x]")); // never marks for the agent
  });

  it("[x] on a command criterion needs a passing record for its current wording", () => {
    mark("D1");
    mark("D3"); // manual: nothing to run, not ours to judge
    assert.deepEqual(ids(), ["unverified:D1"]);
    p.write("check.js", "console.error('2 tests failed'); process.exit(1);\n");
    assert.equal(p.run("verify.mjs", ["D1"]).status, 1);
    let v = guard.check(p.state).violations;
    assert.deepEqual(v.map((x) => x.id), ["unverified:D1"]);
    assert.ok(v[0].detail.includes("exited 1"));
    p.write("check.js", "process.exit(0);\n");
    const r = p.run("verify.mjs", ["D1"]);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.stdout.includes("D1  PASS") && r.stdout.includes("1/1 command(s) passed"));
    assert.deepEqual(ids(), []);
    v = guard.check(p.state);
    assert.ok(guard.markdown(v).includes("| D1 | `node check.js` | 0 |"));
  });

  it("a command that hangs is cut off and counts as failed", () => {
    done("- [ ] D1 — never returns | verify: `node -e \"setTimeout(()=>{}, 60000)\"` | attempts: 0\n");
    const r = p.run("verify.mjs", ["--timeout", "1", "--json"]);
    assert.equal(r.status, 1);
    const rec = JSON.parse(r.stdout).results[0].record;
    assert.deepEqual([rec.exit, rec.timed_out], [124, true]);
  });
});

describe("stop hook and integrity", () => {
  beforeEach(() => {
    setup();
    p.register("s1");
  });
  const hook = () => {
    const r = p.run("stop-hook.mjs", ["--env", "claude-code"], { input: JSON.stringify({ session_id: "s1", cwd: p.root }) });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim() ? JSON.parse(r.stdout) : null;
  };

  it("seals at the first stop after the gate, without being asked", () => {
    assert.equal(guard.readLock(p.state), null);
    assert.equal(hook().decision, "block"); // open criteria: the usual continuation
    assert.ok(guard.readLock(p.state));
  });

  it("DONE is refused while a test was loosened or an [x] was never run", () => {
    hook();
    p.write("tests/parser.test.js", "test('quoted', () => {});\n");
    done(DONE.replace(/- \[ \]/g, "- [x]"));
    p.writeState({ status: "DONE", gate: "approved" });
    const out = hook();
    assert.equal(out.decision, "block");
    assert.ok(out.reason.includes("says DONE but integrity findings"));
    assert.ok(out.reason.includes("protected:tests/parser.test.js") && out.reason.includes("unverified:D1"));

    spawnSync("git", ["checkout", "--", "tests/parser.test.js"], { cwd: p.root }); // undo the shortcut
    assert.equal(p.run("verify.mjs").status, 0); // and really run the commands
    assert.ok(hook().reason.includes("unreviewed")); // nobody independent checked yet
    const answer = "## Verdict per criterion\n- D1: PASSED — ok\n- D2: PASSED — ok\n- D3: PASSED — ok\n\n## Final verdict\nAPPROVED\n";
    assert.equal(p.run("verification.mjs", ["record"], { input: answer }).status, 0);
    assert.equal(hook(), null);
  });
});
