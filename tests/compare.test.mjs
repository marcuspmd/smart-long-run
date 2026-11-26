/** compare.mjs: option parsing, test-command detection, blinding, and a full run against a fake `claude` CLI. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { cleanEnv, detectTestCommand, judgePrompt, parseArgs, redact } from "../scripts/compare.mjs";
import { SCRIPTS } from "./helpers.mjs";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "slr-compare-test-"));
const write = (root, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), text);
};

describe("compare.mjs — pieces", () => {
  it("parses the request and the options", () => {
    const o = parseArgs(["add", "a", "--test", "npm test", "--budget-usd", "3", "feature", "--sequential"]);
    assert.equal(o.prompt, "add a feature");
    assert.equal(o.test, "npm test");
    assert.equal(o.budgetUsd, 3);
    assert.equal(o.sequential, true);
    assert.equal(o.model, "sonnet");
    assert.throws(() => parseArgs(["x", "--timeout", "0"]), /positive/);
    assert.throws(() => parseArgs(["x", "--nope"]), /unknown option/);
  });

  it("detects the test command from the project files", () => {
    const d = tmp();
    assert.equal(detectTestCommand(d), null);
    write(d, "package.json", JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }));
    assert.equal(detectTestCommand(d), null);
    write(d, "package.json", JSON.stringify({ scripts: { test: "node --test" } }));
    assert.equal(detectTestCommand(d), "npm test");
    write(d, "pnpm-lock.yaml", "");
    assert.equal(detectTestCommand(d), "pnpm test");
    const p = tmp();
    write(p, "tests/test_x.py", "");
    assert.equal(detectTestCommand(p), "python3 -m unittest discover");
    const g = tmp();
    write(g, "go.mod", "module x");
    assert.equal(detectTestCommand(g), "go test ./...");
  });

  it("hides what would tell the judge which side used the skill", () => {
    const s = redact("Used smart-long-run; see .longrun/feat/REPORT.md and the .longrun folder. Smart Long Run said DONE.");
    assert.doesNotMatch(s, /long.?run/i);
    const p = judgePrompt("do X", { A: side("Per .longrun/x/DONE.md all criteria pass (smart-long-run)"), B: side("done") });
    assert.doesNotMatch(p, /smart-long-run|\.longrun/);
    assert.match(p, /IMPLEMENTATION A[\s\S]*IMPLEMENTATION B/);
  });

  it("keeps CLAUDE_CONFIG_DIR but drops the variables of the outer agent session", () => {
    const e = cleanEnv({ CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "s", CLAUDE_CONFIG_DIR: "/c", LONGRUN_RUN: "r", PATH: "/bin" });
    assert.deepEqual(e, { CLAUDE_CONFIG_DIR: "/c", PATH: "/bin" });
  });
});

const side = (final_message) => ({ final_message, test: null, diff: { stat: "", patch: "" } });

// A fake `claude`: the agent writes a different sum() per arm; the judge prefers whichever side has passing tests.
const FAKE = `#!/usr/bin/env node
const fs = require("fs");
const a = process.argv.slice(2);
if (a[0] === "--version") { console.log("9.9.9 (fake)"); process.exit(0); }
if (a.includes("--tools")) {
  const p = fs.readFileSync(0, "utf8");
  fs.writeFileSync(process.env.FAKE_LOG + ".judge", p);
  const passA = /IMPLEMENTATION A =====\\nTEST COMMAND: [^\\n]*exit 0/.test(p);
  const v = { winner: passA ? "A" : "B", score_A: passA ? 9 : 3, score_B: passA ? 3 : 9,
    requirements: [{ requirement: "sum works", A: passA ? "met" : "missing", B: passA ? "missing" : "met" }],
    problems_A: "-", problems_B: "-", verdict: "one passes the tests" };
  console.log(JSON.stringify({ result: "ok " + JSON.stringify(v), total_cost_usd: 0.01 }));
  process.exit(0);
}
const prompt = a[a.indexOf("-p") + 1];
const withSkill = a.includes("--plugin-dir");
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ withSkill, prompt, cwd: process.cwd(), args: a }) + "\\n");
fs.writeFileSync("sum.js", withSkill ? "module.exports = (a, b) => a + b;\\n" : "module.exports = (a, b) => a - b;\\n");
console.log(JSON.stringify({ session_id: withSkill ? "s-with" : "s-without", subtype: "success", num_turns: 4,
  total_cost_usd: 0.5, result: withSkill ? "Done; see .longrun/sum/REPORT.md" : "Done." }));
`;

describe("compare.mjs — end to end with a fake claude", () => {
  it("runs both arms on worktrees, commits each on its branch, tests, judges blind and reports", () => {
    const repo = tmp();
    const bin = tmp();
    const logf = path.join(tmp(), "calls.jsonl");
    fs.writeFileSync(path.join(bin, "claude"), FAKE, { mode: 0o755 });
    write(repo, "package.json", JSON.stringify({ name: "x", scripts: { test: "node test.js" } }));
    write(repo, "sum.js", "module.exports = () => { throw new Error('todo'); };\n");
    write(repo, "test.js", "const s = require('./sum'); if (s(2, 3) !== 5) { console.error('FAIL'); process.exit(1); } console.log('ok');\n");
    const g = (...args) => spawnSync("git", args, { cwd: repo, encoding: "utf8" });
    g("init", "-q", "-b", "main");
    g("add", "-A");
    g("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "init");
    write(repo, "dirty.txt", "uncommitted\n");

    const env = { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, FAKE_LOG: logf, CLAUDE_CONFIG_DIR: tmp() };
    delete env.CLAUDECODE;
    const r = spawnSync("node", [path.join(SCRIPTS, "compare.mjs"), "implement sum(a, b)", "--budget-usd", "1"],
      { cwd: repo, env, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr + r.stdout);

    const calls = fs.readFileSync(logf, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.equal(calls.length, 2);
    const w = calls.find((c) => c.withSkill);
    const wo = calls.find((c) => !c.withSkill);
    assert.match(w.prompt, /smart-long-run/);
    assert.doesNotMatch(wo.prompt, /smart-long-run/);
    assert.ok(w.prompt.endsWith(wo.prompt), "same request and autonomy note in both arms");
    assert.ok(wo.args.includes("--setting-sources"));
    assert.notEqual(w.cwd, wo.cwd);
    assert.ok(!w.cwd.startsWith(fs.realpathSync(repo)), "agents ran in worktrees, not in the checkout");

    const judgeInput = fs.readFileSync(`${logf}.judge`, "utf8");
    assert.doesNotMatch(judgeInput, /smart-long-run|\.longrun/);

    const report = r.stdout.match(/REPORT (.+)/)[1].trim();
    const md = fs.readFileSync(report, "utf8");
    const res = JSON.parse(fs.readFileSync(path.join(path.dirname(report), "results.json"), "utf8"));
    assert.equal(res.test_cmd, "npm test");
    assert.equal(res.results.with.test.exit, 0);
    assert.notEqual(res.results.without.test.exit, 0);
    assert.equal(res.judge.winner, "with");
    assert.equal(res.judge.score.with, 9);
    assert.equal(res.results.with.diff.files, 1);
    assert.match(md, /Winner: with skill/);
    assert.match(md, /uncommitted changes/);
    assert.match(md, /\| Tests \(`npm test`\) \| ✓ pass \| ✗ exit 1 \|/);

    // the branches keep each arm's work; the hook is not in the commit; the checkout is untouched
    const branches = g("branch", "--list", "slr-compare/*").stdout;
    assert.match(branches, /\/with/);
    assert.match(branches, /\/without/);
    const withBranch = res.results.with.branch;
    assert.match(g("show", `${withBranch}:sum.js`).stdout, /a \+ b/);
    assert.notEqual(g("cat-file", "-e", `${withBranch}:.claude/settings.local.json`).status, 0);
    assert.equal(g("rev-parse", "--abbrev-ref", "HEAD").stdout.trim(), "main");
    assert.match(fs.readFileSync(path.join(repo, "sum.js"), "utf8"), /todo/);
    assert.equal(g("worktree", "list").stdout.trim().split("\n").length, 1, "worktrees removed");
    assert.doesNotMatch(g("status", "--porcelain").stdout, /longrun-compare/, "report folder is git-excluded");
  });
});
