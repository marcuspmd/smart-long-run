/** D63: guard scope without --end-of-options; the stop hook counts `by: subagent (…)` as a subagent; docs state the real conditions. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import * as guard from "../scripts/guard.mjs";
import { project } from "./helpers.mjs";

let p;
beforeEach(() => { p = project(); });
afterEach(() => p.cleanup());
const writePlan = (txt) => fs.writeFileSync(path.join(p.state, "PLAN.md"), "# Plan\n\n" + txt);

describe("guard scope", () => {
  it("does not pass --end-of-options to git; --from -x still exits 2; no --from works", () => {
    assert.doesNotMatch(fs.readFileSync(path.resolve("scripts/guard.mjs"), "utf8"), /--end-of-options/);
    p.writeState({ gate: "approved" });
    p.write(".longrun/REQUEST.md", "# Request\n\nx\n");
    p.write("a.js", "1\n");
    const g = (...a) => assert.equal(spawnSync("git", a, { cwd: p.root, env: { ...process.env, GIT_AUTHOR_NAME: "a", GIT_AUTHOR_EMAIL: "a@a", GIT_COMMITTER_NAME: "a", GIT_COMMITTER_EMAIL: "a@a" } }).status, 0);
    g("init", "-q"); g("add", "-A"); g("commit", "-q", "-m", "base");
    guard.seal(p.state);
    const run = (...a) => spawnSync("node", [path.resolve("scripts/guard.mjs"), "scope", p.state, ...a, "a.js"], { cwd: p.root, encoding: "utf8" });
    assert.equal(run("--from", "-x").status, 2);
    const ok = run();
    assert.notEqual(ok.status, 2, ok.stdout + ok.stderr);
  });
});

describe("stop hook with `by: subagent (codex)`", () => {
  it("steps by `subagent (codex)` filling the cap let the turn end", () => {
    p.writeState();
    p.register("s1");
    p.write(".ai/long-run.yml", "limits:\n  max_parallel_agents: 2\n");
    writePlan("## Stage 1 — work · parallel\n- [~] T1.1 a (D1) | files: a/** | by: subagent (codex)\n- [~] T1.2 b | files: b/** | by: subagent (codex)\n- [ ] T1.3 c | files: c/** | by: subagent\n");
    const r = p.run("stop-hook.mjs", ["--env", "claude-code"], { input: JSON.stringify({ session_id: "s1", transcript_path: "/nope.jsonl", cwd: p.root, hook_event_name: "Stop" }) });
    assert.equal(r.status, 0, r.stderr);
    const out = r.stdout.trim();
    assert.ok(!(out.startsWith("{") && JSON.parse(out).decision === "block"), out);
  });
  it("idleWaiting treats `subagent (codex)` like `subagent`", async () => {
    const { idleWaiting } = await import("../scripts/stop-hook.mjs");
    const plan = { exists: true, total: 2, ready: [], activeTasks: [{ id: "T1.1", by: "subagent (codex)" }] };
    assert.match(idleWaiting(p.state, plan) || "", /waiting on subagents \(T1\.1\)/);
  });
});

describe("docs", () => {
  const read = (f) => fs.readFileSync(path.resolve("references", f), "utf8");
  it("optional.md: the env.mjs warning covers every hook", () => {
    assert.doesNotMatch(read("optional.md"), /hooks\.post_\*/);
  });
  it("parallel.md describes the stop-hook condition; verifier.md the outside-commit rule", () => {
    assert.match(read("parallel.md"), /every active step is a subagent's/);
    const v = read("verifier.md");
    assert.match(v, /commit_per_milestone/);
    assert.match(v, /quoted/);
  });
});
