/**
 * The medium points of the December review, as behaviour:
 *   M1 env.mjs says whether a finished subagent wakes the main session (only there may the turn end while they run);
 *   M2 WAITING_USER does not stop the run while criteria that do not depend on the [?] ones are still open;
 *   M3 the stop hook never leaves a run IN_PROGRESS when it stops forcing: BLOCKED (no progress) or PAUSED (budget);
 *   M4 a failed own check (plan.mjs done --verify) counts as a failed attempt, with the change of approach and the stop;
 *   M5 the verifier gets the files changed since the seal, not the run's own account;
 *   M6 a run with gate: assumed and no stop hook says so at the top of its report;
 *   S2 a run with only [?] criteria left ends PARTIAL, never DONE.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { describe as envDescribe } from "../scripts/env.mjs";
import { build } from "../scripts/report.mjs";
import { parseDone, parseState } from "../scripts/state.mjs";
import { workableWhileWaiting } from "../scripts/stop-hook.mjs";
import { scope, scopeText } from "../scripts/verification.mjs";
import * as guard from "../scripts/guard.mjs";
import { SCRIPTS, assistant, at, minutes, project, user } from "./helpers.mjs";

let p;
beforeEach(() => {
  p = project();
  p.writeState();
});
afterEach(() => p.cleanup());

const done = (text) => fs.writeFileSync(path.join(p.state, "DONE.md"), text);
const log = () => fs.readFileSync(path.join(p.state, "LOG.md"), "utf8");
const hook = (env = {}) => {
  const r = p.run("stop-hook.mjs", ["--env", "claude-code"], { input: JSON.stringify({ session_id: "s1", cwd: p.root }), env });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim() ? JSON.parse(r.stdout) : null;
};

describe("M1 — does a finished subagent wake the main session?", () => {
  it("Claude Code and Antigravity: end the turn; Codex, Gemini CLI and other agents: wait in this turn", () => {
    const at = (env) => envDescribe(p.root, { LONGRUN_ENV: env });
    assert.equal(at("claude-code").wakes, true);
    assert.equal(at("antigravity").wakes, true);
    for (const env of ["codex", "gemini-cli", "other"]) {
      const info = at(env);
      assert.equal(info.wakes, false, env);
      assert.match(info.wake, /wait for each result in this turn/);
    }
    const r = spawnSync(process.execPath, [path.join(SCRIPTS, "env.mjs"), "--get", "wake", "--root", p.root],
      { encoding: "utf8", env: { ...process.env, LONGRUN_ENV: "codex" } });
    assert.match(r.stdout, /nothing wakes you/);
  });
});

describe("M2 — WAITING_USER finishes what does not depend on the decision", () => {
  const DONE = "## Task-specific\n" +
    "- [?] D1 (R1) — publish the package | verify: by hand | attempts: 0\n" +
    "- [ ] D2 (R2) — release notes | verify: by hand | after: D1 | attempts: 0\n" +
    "- [ ] D3 (R3) — parser | verify: by hand | attempts: 0\n" +
    "- [ ] D4 (R3) — CLI | verify: by hand | after: D3 | attempts: 0\n" +
    "## Nothing broken\n- [ ] D5 — suite | verify: by hand | attempts: 0\n";

  it("lists the open criteria that do not depend, through after:, on a [?] one", () => {
    done(DONE);
    assert.deepEqual(workableWhileWaiting(p.state), ["D3", "D4"]);
    done(DONE.replace("- [ ] D3", "- [x] D3").replace("- [ ] D4", "- [x] D4"));
    assert.deepEqual(workableWhileWaiting(p.state), []);
    done("- [ ] D1 — x | verify: by hand | attempts: 0\n"); // WAITING_USER for another reason: nothing is held
    assert.deepEqual(workableWhileWaiting(p.state), []);
  });

  it("the stop hook sends the session back twice to finish them, then lets it wait", () => {
    p.register("s1");
    p.writeState({ status: "WAITING_USER" });
    done(DONE);
    for (let i = 0; i < 2; i++) {
      const out = hook();
      assert.equal(out.decision, "block");
      assert.match(out.reason, /WAITING_USER, but D3, D4 do not depend on the criteria waiting for the user/);
    }
    assert.equal(hook(), null);
    assert.equal(hook(), null, "told twice: it does not start over at the next stop");
  });
});

describe("M3 — the stop hook never leaves a run IN_PROGRESS", () => {
  beforeEach(() => p.register("s1"));

  it("no progress: asks twice for BLOCKED with a report, then sets BLOCKED itself and writes the report", () => {
    const env = { LONGRUN_MAX_CONTINUES: "2" };
    for (let i = 0; i < 2; i++) assert.match(hook(env).reason, /is not finished/);
    for (let i = 0; i < 2; i++) {
      const out = hook(env);
      assert.match(out.reason, /no progress in 2 forced continuations — stop here/);
      assert.match(out.reason, /stop_reason: no_progress/);
    }
    assert.equal(hook(env), null);
    const st = parseState(p.state);
    assert.equal(st.status, "BLOCKED");
    assert.equal(st.stop_reason, "no_progress");
    assert.match(log(), /BLOCKED set by the stop hook \(no_progress\)\n- why: no progress in 2 forced continuations/);
    assert.match(fs.readFileSync(path.join(p.state, "REPORT.md"), "utf8"), /\*\*Status: BLOCKED\*\*/);
    assert.equal(hook(env), null);
  });

  it("LONGRUN_MAX_CONTINUES=0 still never forces, and never closes the run", () => {
    assert.equal(hook({ LONGRUN_MAX_CONTINUES: "0" }), null);
    assert.equal(parseState(p.state).status, "IN_PROGRESS");
  });

  it("the budget comes before the no-progress limit: a stuck run out of budget is paused, not blocked", () => {
    p.writeTranscript("s1", [user(at(minutes(1))), assistant(at(minutes(11)), "a")]);
    p.writeState({ budget_time: "5m" });
    const env = { LONGRUN_MAX_CONTINUES: "1" };
    for (let i = 0; i < 2; i++) assert.match(hook(env).reason, /budget exceeded/);
    assert.equal(hook(env), null);
    const st = parseState(p.state);
    assert.equal(st.status, "PAUSED");
    assert.equal(st.stop_reason, "time_limit");
  });
});

describe("M4 — failed own checks count as attempts", () => {
  const plan = (...args) => spawnSync(process.execPath, [path.join(SCRIPTS, "plan.mjs"), p.state, ...args], { encoding: "utf8" });
  beforeEach(() => {
    p.writeState({ phase: "execution" });
    done("# Done criteria\n\n## Task-specific\n- [ ] D1 (R1) — first | verify: `node -e process.exit(3)` exits 0 | files: src/a* | attempts: 0\n");
    fs.writeFileSync(path.join(p.state, "PLAN.md"), ["# Plan", "", "## Stage 1 — First · sequential", "> one thing",
      "- [ ] T1.1 First thing (D1) | files: src/a* | by: main", "  - how: write a", "  - check: `node -e 0`", ""].join("\n"));
    assert.equal(plan("start", "T1.1").status, 0);
  });
  const attempts = () => parseDone(p.state)[0].attempts;
  const fail = () => {
    const r = plan("done", "T1.1", "--summary", "built the first thing", "--verify");
    assert.equal(r.status, 1);
    return r.stderr;
  };

  it("each failed --verify adds one; at 3 the change of approach, at 6 the stop", () => {
    assert.doesNotMatch(fail(), /CHANGE OF APPROACH/);
    assert.equal(attempts(), 1);
    fail();
    assert.match(fail(), /D1 has failed 3 times \(your checks and verifier rounds\): log "CHANGE OF APPROACH"/);
    assert.equal(attempts(), 3);
    fail();
    fail();
    assert.match(fail(), /⛔ D1 has failed 6 times[^\n]*Mark it \[\?\] in DONE\.md/);
    assert.equal(attempts(), 6);
  });

  it("the limit follows limits.max_failures_per_criterion, and attempts are not the contract", () => {
    p.write(".ai/long-run.yml", "limits:\n  max_failures_per_criterion: 1\n");
    p.writeState({ phase: "execution", gate: "approved" });
    guard.seal(p.state);
    assert.match(fail(), /D1 has failed 1 times/);
    assert.match(fail(), /⛔ D1 has failed 2 times/);
    assert.ok(!guard.check(p.state).violations.some((v) => /criterion_changed/.test(v.id)));
  });
});

describe("M5 — the verifier gets the files changed since the seal", () => {
  it("scope lists them and says not to pass plan.mjs report", () => {
    const git = (...a) => assert.equal(spawnSync("git", a, { cwd: p.root, encoding: "utf8",
      env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } }).status, 0);
    p.write("src/a.js", "1\n");
    git("init", "-q");
    git("add", "-A");
    git("commit", "-q", "-m", "base");
    p.writeState({ gate: "approved" });
    done("- [ ] D1 (R1) — a | verify: by hand | files: src/** | attempts: 0\n");
    guard.seal(p.state);
    p.write("src/a.js", "2\n");
    p.write("src/b.js", "new\n");
    const s = scope(p.state);
    assert.deepEqual(s.sinceSeal.sort(), ["src/a.js", "src/b.js"]);
    const text = scopeText(s).join("\n");
    assert.match(text, /files changed since the seal \(not plan\.mjs report[^)]*\): src\/a\.js, src\/b\.js|files changed since the seal \(not plan\.mjs report[^)]*\): src\/b\.js, src\/a\.js/);
    assert.equal(scope(p.state, { early: true }).sinceSeal, undefined, "an early round gets its own scope");
  });

  it("the verifier prompt no longer hands it the run's own account", () => {
    const md = fs.readFileSync(path.join(SCRIPTS, "..", "references", "verifier.md"), "utf8");
    const prompt = md.split("```")[1];
    assert.doesNotMatch(prompt, /plan\.mjs report/);
    assert.match(prompt, /Files changed since the contract was sealed/);
    assert.match(prompt, /Before you open DONE\.md/);
  });
});

describe("M6 — continuity at the top of the report", () => {
  it("gate: assumed with no stop hook: the report says the run was held by the protocol only", () => {
    p.writeState({ gate: "assumed" });
    assert.match(build(p.state), /^\*\*Continuity: protocol only\*\*/m);
  });

  it("goal mode logged a stop hook: no such line; an approved gate: no such line", () => {
    p.writeState({ gate: "assumed" });
    fs.appendFileSync(path.join(p.state, "LOG.md"), "\n## 2026-11-15 12:00 — goal mode — continuity: stop hook\n");
    assert.doesNotMatch(build(p.state), /Continuity: protocol only/);
    p.writeState({ gate: "approved" });
    fs.writeFileSync(path.join(p.state, "LOG.md"), "# Log\n");
    assert.doesNotMatch(build(p.state), /Continuity: protocol only/);
  });
});

describe("S2 — only [?] criteria left", () => {
  beforeEach(() => p.register("s1"));

  it("IN_PROGRESS: asks twice to close PARTIAL with the [?] first, then sets PARTIAL itself", () => {
    done("- [x] D1 — x | verify: by hand | attempts: 0\n- [?] D2 — y | verify: by hand | attempts: 0\n");
    for (let i = 0; i < 2; i++) assert.match(hook().reason, /passed or waits for the user \(\[\?\]: 1\)/);
    assert.equal(hook(), null);
    const st = parseState(p.state);
    assert.equal(st.status, "PARTIAL");
    assert.equal(st.stop_reason, "waiting_user_decision");
  });

  it("a DONE with a [?] criterion is refused and ends PARTIAL", () => {
    p.writeState({ status: "DONE" });
    done("- [x] D1 — x | verify: by hand | attempts: 0\n- [?] D2 — y | verify: by hand | attempts: 0\n");
    assert.match(hook().reason, /wait for the user's decision/);
    hook();
    assert.equal(hook(), null);
    assert.equal(parseState(p.state).status, "PARTIAL");
    assert.match(build(p.state), /DONE refused|\*\*Status: PARTIAL/);
  });
});

describe("M7 / M8 — SKILL.md", () => {
  const skill = fs.readFileSync(path.join(SCRIPTS, "..", "SKILL.md"), "utf8");
  const desc = skill.match(/^description: '((?:[^']|'')*)'$/m)[1].replace(/''/g, "'");

  it("the description fits the 1024-character limit and keeps the triggers of a real handoff", () => {
    assert.ok(desc.length <= 1024, `description is ${desc.length} characters`);
    for (const t of ["toca sozinho até ficar pronto", "roda até ficar pronto", "vou sair", "/long-run", "run this to completion", "com limite de 3 horas", "continua de onde parou"])
      assert.ok(desc.includes(t), t);
  });

  it("phrases common in watched work no longer trigger it on their own", () => {
    for (const t of ["sem me perguntar", "volto mais tarde", "keep going until the tests pass"]) assert.ok(!desc.includes(t), t);
    assert.match(desc, /Not for questions, quick edits or work the user is watching/);
  });

  it("says what changes without hooks or subagents, and where to keep the state", () => {
    assert.match(skill, /\*\*Without hooks or subagents\*\* \(Claude app, others\)/);
    assert.match(skill, /recorded self-check/);
    assert.match(skill, /Keep `\.longrun\/` where it outlives the conversation/);
  });
});
