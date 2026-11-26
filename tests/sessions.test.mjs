/** A run belongs to the sessions attached to it: the stop hook and usage.mjs ignore everybody else. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import * as session from "../scripts/session.mjs";
import { findStateDir } from "../scripts/statedir.mjs";
import * as usage from "../scripts/usage.mjs";
import { assistant, at, gHeader, gModel, gUser, minutes, project, user } from "./helpers.mjs";

let p;
beforeEach(() => { p = project(); });
afterEach(() => p.cleanup());

const hook = (payload, env = {}) => {
  const r = p.run("stop-hook.mjs", ["--env", "claude-code"], { input: JSON.stringify({ cwd: p.root, ...payload }), env });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim() ? JSON.parse(r.stdout) : null;
};

describe("stop hook ownership", () => {
  it("another session in the same project is not held and not counted", () => {
    p.writeState();
    p.writeTranscript("owner", [user(at(minutes(1))), assistant(at(minutes(2)), "a")]);
    p.writeTranscript("stranger", [user(at(minutes(1))), assistant(at(minutes(2)), "b", { o: 9000 })]);
    p.register("owner");
    assert.equal(hook({ session_id: "stranger" }), null); // free to stop
    assert.deepEqual(p.meta().sessions.map((s) => s.id), ["owner"]); // and never added to the run
    assert.ok(!fs.existsSync(path.join(p.state, ".hook_count")));
    assert.equal(hook({ session_id: "owner" }).decision, "block");
    assert.equal(usage.measure(p.state).tokens, 1110); // the stranger's 9000 output tokens are not ours
  });

  it("an abandoned run (no session attached) holds nobody", () => {
    p.writeState(); // IN_PROGRESS with an open criterion, left behind
    for (const sid of ["s1", "s2"]) assert.equal(hook({ session_id: sid }), null);
    assert.ok(!fs.existsSync(path.join(p.state, "usage.json")));
  });

  it("two runs side by side: each session is held on its own run", () => {
    fs.rmSync(path.join(p.state, "DONE.md"));
    fs.rmSync(path.join(p.state, "LOG.md"));
    const alpha = p.addRun("alpha");
    const beta = p.addRun("beta", { done: "- [ ] D1 — x | verify: true | attempts: 0\n- [ ] D2 — y | verify: true | attempts: 0\n" });
    p.registerIn(alpha, "sa");
    p.registerIn(beta, "sb");
    fs.writeFileSync(path.join(p.state, "current"), "beta\n"); // the pointer names the newest run only
    const a = hook({ session_id: "sa" });
    const b = hook({ session_id: "sb" });
    assert.ok(a.reason.includes("alpha/STATE.md") && a.reason.includes("1 open criteria"));
    assert.ok(b.reason.includes("beta/STATE.md") && b.reason.includes("2 open criteria"));
    assert.equal(hook({ session_id: "sc" }), null);
  });

  it("a finished run lets its own session stop", () => {
    p.writeState({ status: "BLOCKED" });
    p.register("s1");
    assert.equal(hook({ session_id: "s1" }), null);
  });
});

describe("attach", () => {
  it("new-run.sh attaches the session of the agent that runs it", () => {
    for (const [slug, env, want] of [
      ["a", { CLAUDE_CODE_SESSION_ID: "c-1" }, ["claude", "c-1"]],
      ["b", { ANTIGRAVITY_CONVERSATION_ID: "6737e363-ea15-40ca-8846-8aed02f73388" }, ["antigravity", "6737e363-ea15-40ca-8846-8aed02f73388"]],
      ["c", { GEMINI_SESSION_ID: "cd82db55-0000-4000-8000-000000000001" }, ["gemini", "cd82db55-0000-4000-8000-000000000001"]],
      ["d", { CODEX_THREAD_ID: "019a8f3c-1111-7222-8333-444444444444" }, ["codex", "019a8f3c-1111-7222-8333-444444444444"]],
    ]) {
      const r = p.run("new-run.sh", [slug], { env });
      assert.equal(r.status, 0, r.stderr);
      const s = p.meta(path.join(p.state, slug)).sessions;
      assert.deepEqual(s.map((x) => [x.provider, x.id]), [want], slug);
    }
  });

  it("LONGRUN_ENV picks the agent when one was started from another one's shell", () => {
    const env = { CLAUDE_CODE_SESSION_ID: "outer", ANTIGRAVITY_CONVERSATION_ID: "inner" };
    assert.deepEqual(session.currentSession(env), { provider: "claude", id: "outer" });
    assert.deepEqual(session.currentSession({ ...env, LONGRUN_ENV: "antigravity" }), { provider: "antigravity", id: "inner" });
    assert.deepEqual(session.currentSession({ ...env, LONGRUN_SESSION: "gemini:g-9" }), { provider: "gemini", id: "g-9" });
    assert.equal(session.currentSession({}), null);
  });

  it("without a session id the run is claimed by the transcript that shows the attach line", () => {
    const r = p.run("new-run.sh", ["demo"]); // no agent variables at all
    assert.equal(r.status, 0, r.stderr);
    const line = r.stdout.split("\n").find((l) => l.startsWith("smart-long-run attach: demo "));
    assert.ok(line, r.stdout);
    const run = path.join(p.state, "demo");
    const token = line.split(" ").pop();
    assert.equal(p.meta(run).sessions.length, 0);
    assert.ok(!fs.readFileSync(path.join(run, "usage.json"), "utf8").includes(token)); // only its hash is stored
    fs.appendFileSync(path.join(run, "DONE.md"), "- [ ] D1 — x | verify: true | attempts: 0\n");

    // a session that never ran new-run.sh: not the owner
    const other = p.writeTranscript("other", [user(new Date())]);
    assert.equal(hook({ session_id: "other", transcript_path: other }), null);
    assert.equal(p.meta(run).sessions.length, 0);

    // the session whose transcript holds the tool output of new-run.sh: the owner
    const mine = p.writeTranscript("mine", [{ type: "user", timestamp: new Date().toISOString(),
      message: { role: "user", content: [{ type: "tool_result", content: r.stdout }] } }]);
    assert.equal(hook({ session_id: "mine", transcript_path: mine }).decision, "block");
    assert.deepEqual(p.meta(run).sessions.map((s) => s.id), ["mine"]);
    assert.equal(p.meta(run).claims, undefined); // a token binds once
  });

  it("Gemini CLI (no session id in the shell): the AfterAgent hook binds the session that ran new-run.sh", () => {
    const r = p.run("new-run.sh", ["demo"], { env: { LONGRUN_ENV: "gemini-cli" } });
    const run = path.join(p.state, "demo");
    fs.appendFileSync(path.join(run, "DONE.md"), "- [ ] D1 — x | verify: true | attempts: 0\n");
    const sid = "cd82db55-1111-4222-8333-444444444444";
    // the CLI stores the shell tool's output inside the model message that called it
    const f = p.writeGemini(sid, [gHeader(sid), gUser(new Date(), "u1"),
      { ...gModel(new Date(), "m1"), toolCalls: [{ id: "t1", name: "run_shell_command", args: { command: "bash new-run.sh demo" },
        result: [{ functionResponse: { id: "t1", name: "run_shell_command", response: { output: r.stdout } } }], status: "success" }] }]);
    const out = p.run("stop-hook.mjs", ["--env", "gemini-cli"], { input: JSON.stringify({ session_id: sid, transcript_path: f,
      cwd: p.root, hook_event_name: "AfterAgent", stop_hook_active: false }), env: { GEMINI_PROJECT_DIR: p.root } });
    assert.equal(JSON.parse(out.stdout).decision, "deny");
    assert.deepEqual(p.meta(run).sessions.map((x) => [x.provider, x.id]), [["gemini", sid]]);
    assert.equal(usage.measure(run).tokens, 700); // and its tokens are now the run's
  });

  it("usage.mjs resolves a pending claim without any hook", () => {
    const r = p.run("new-run.sh", ["demo"]);
    const run = path.join(p.state, "demo");
    p.writeTranscript("mine", [{ type: "user", timestamp: new Date().toISOString(), message: { role: "user", content: r.stdout } },
      assistant(new Date(), "m1")]);
    p.writeTranscript("other", [user(new Date()), assistant(new Date(), "m2", { o: 5000 })]);
    const u = usage.checkpoint(run);
    assert.deepEqual(p.meta(run).sessions.map((s) => s.id), ["mine"]);
    assert.equal(u.tokens, 1110);
  });

  it("--check attaches the working session; looking at the usage does not", () => {
    p.writeState();
    const env = { CLAUDE_CODE_SESSION_ID: "worker" };
    assert.equal(p.run("usage.mjs", [], { env: { CLAUDE_CODE_SESSION_ID: "curious" } }).status, 0);
    assert.equal(p.run("usage.mjs", ["--markdown"], { env: { CLAUDE_CODE_SESSION_ID: "curious" } }).status, 0);
    assert.deepEqual(p.meta().sessions, []);
    assert.equal(p.run("usage.mjs", ["--check"], { env }).status, 0);
    assert.deepEqual(p.meta().sessions.map((s) => s.id), ["worker"]);
  });

  it("session.mjs attach / show / whoami", () => {
    p.writeState();
    let r = p.run("session.mjs", ["attach"], { env: { GEMINI_SESSION_ID: "g-1" } });
    assert.ok(r.stdout.includes("gemini:g-1 attached"));
    r = p.run("session.mjs", ["attach", "--session", "antigravity:conv-2"]);
    assert.equal(r.status, 0, r.stderr);
    r = p.run("session.mjs", ["show", "--json"]);
    assert.deepEqual(JSON.parse(r.stdout).sessions.map((s) => `${s.provider}:${s.id}`), ["gemini:g-1", "antigravity:conv-2"]);
    assert.equal(p.run("session.mjs", ["whoami"]).status, 1);
    assert.equal(p.run("session.mjs", ["whoami"], { env: { CLAUDE_CODE_SESSION_ID: "c-7" } }).stdout.trim(), "claude:c-7");
  });
});

describe("which run a script works on", () => {
  let alpha;
  let beta;
  beforeEach(() => {
    fs.rmSync(path.join(p.state, "DONE.md"));
    fs.rmSync(path.join(p.state, "LOG.md"));
    alpha = p.addRun("alpha");
    beta = p.addRun("beta");
    p.registerIn(alpha, "sa");
    fs.writeFileSync(path.join(p.state, "current"), "beta\n");
  });
  const real = (d) => fs.realpathSync(d);

  it("the session's own run wins over the `current` pointer", () => {
    assert.equal(findStateDir(p.root), real(beta)); // nobody in particular: the pointer
    process.env.CLAUDE_CODE_SESSION_ID = "sa";
    assert.equal(findStateDir(p.root), real(alpha));
    process.env.CLAUDE_CODE_SESSION_ID = "someone-else";
    assert.equal(findStateDir(p.root), real(beta));
  });

  it("LONGRUN_RUN and an explicit slug win over everything", () => {
    process.env.CLAUDE_CODE_SESSION_ID = "sa";
    process.env.LONGRUN_RUN = "beta";
    assert.equal(findStateDir(p.root), real(beta));
    delete process.env.LONGRUN_RUN;
    assert.equal(real(findStateDir(path.join(p.root, "beta"))), real(beta));
  });
});
