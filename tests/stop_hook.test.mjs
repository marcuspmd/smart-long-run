/** The stop hook speaks each agent's protocol: payload in, decision out. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import * as stopHook from "../scripts/stop-hook.mjs";
import { aModel, aUser, at, cMeta, cTokens, cTurn, gHeader, gModel, gUser, minutes, project } from "./helpers.mjs";

let p;
beforeEach(() => {
  p = project();
  p.writeState();
});
afterEach(() => p.cleanup());

const run = (args, payload, env = {}) => {
  const r = p.run("stop-hook.mjs", args, { input: JSON.stringify(payload), env });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};

describe("Claude Code (Stop)", () => {
  const payload = () => ({ session_id: "s1", transcript_path: "/nope.jsonl", cwd: p.root, hook_event_name: "Stop", stop_hook_active: false });
  it("blocks with decision: block; says nothing to let it stop", () => {
    p.register("s1");
    const out = JSON.parse(run(["--env", "claude-code"], payload()));
    assert.equal(out.decision, "block");
    assert.ok(out.reason.includes("1 open criteria (D1)"));
    p.writeState({ status: "PAUSED" });
    assert.equal(run(["--env", "claude-code"], payload()), "");
  });
  it("is recognised from the payload when --env is missing (hooks installed before 1.3)", () => {
    p.register("s1");
    assert.equal(JSON.parse(run([], payload())).decision, "block");
    assert.equal(JSON.parse(p.run("status.mjs", ["--hook"], { input: JSON.stringify(payload()) }).stdout).decision, "block");
  });
  it("lets the turn end while a background subagent runs; blocks again once it reported back", () => {
    p.register("s1");
    const tr = path.join(p.root, "main.jsonl");
    const launch = JSON.stringify({ type: "user", timestamp: new Date().toISOString(), message: { content: [{ type: "tool_result",
      content: [{ type: "text", text: "Async agent launched successfully.\nagentId: a1b2c3 (internal)" }] }] } });
    fs.writeFileSync(tr, launch + "\n");
    assert.equal(run(["--env", "claude-code"], { ...payload(), transcript_path: tr }), "");
    fs.appendFileSync(tr, JSON.stringify({ type: "queue-operation", operation: "enqueue", content: "<task-notification>\n<task-id>a1b2c3</task-id>" }) + "\n");
    assert.equal(JSON.parse(run(["--env", "claude-code"], { ...payload(), transcript_path: tr })).decision, "block");
  });
  it("still keeps the agent going while a subagent runs if another step is ready to start", () => {
    p.register("s1");
    fs.writeFileSync(path.join(p.state, "PLAN.md"), "# Plan\n\n## Stage 1 — work · parallel\n" +
      "- [ ] T1.1 Thing (D1) | by: subagent\n  - how: build it\n");
    const tr = path.join(p.root, "main.jsonl");
    fs.writeFileSync(tr, JSON.stringify({ type: "user", timestamp: new Date().toISOString(), message: { content: "Async agent launched successfully. agentId: v1" } }) + "\n");
    const out = JSON.parse(run(["--env", "claude-code"], { ...payload(), transcript_path: tr }));
    assert.equal(out.decision, "block");
  });
  it("a background subagent silent for over an hour no longer holds the turn open", () => {
    const tr = path.join(p.root, "old.jsonl");
    fs.writeFileSync(tr, JSON.stringify({ type: "user", timestamp: "2026-01-01T00:00:00Z", message: { content: "Async agent launched successfully. agentId: zz9" } }) + "\n");
    assert.deepEqual(stopHook.runningBackgroundAgents(tr, Date.parse("2026-01-01T00:30:00Z")), ["zz9"]);
    assert.deepEqual(stopHook.runningBackgroundAgents(tr, Date.parse("2026-01-01T02:00:00Z")), []);
  });
  it("garbage on stdin never traps the agent", () => {
    const r = p.run("stop-hook.mjs", ["--env", "claude-code"], { input: "not json" });
    assert.deepEqual([r.status, r.stdout], [0, ""]);
  });
});

describe("Gemini CLI (AfterAgent)", () => {
  const sid = "cd82db55-1111-4222-8333-444444444444";
  const payload = () => ({ session_id: sid, transcript_path: p.writeGemini(sid, []), cwd: p.root, hook_event_name: "AfterAgent",
    timestamp: "2026-11-15T12:00:00.000Z", prompt: "go", prompt_response: "done!", stop_hook_active: false });
  it("retries with decision: deny; stdout is always exactly one JSON object", () => {
    p.writeGemini(sid, [gHeader(sid), gUser(at(minutes(1)), "u1"), gModel(at(minutes(2)), "m1")]);
    p.register({ id: sid, provider: "gemini" });
    const raw = run(["--env", "gemini-cli"], payload());
    const out = JSON.parse(raw); // would throw on any stray text: the CLI then ignores the decision
    assert.equal(out.decision, "deny");
    assert.ok(out.reason.includes("open criteria"));
    p.writeState({ status: "WAITING_USER" });
    assert.equal(run(["--env", "gemini-cli"], payload()), "{}");
  });
  it("is recognised from hook_event_name; the project comes from GEMINI_PROJECT_DIR", () => {
    p.register({ id: sid, provider: "gemini" });
    const out = JSON.parse(run([], { ...payload(), cwd: "/somewhere/else" }, { GEMINI_PROJECT_DIR: p.root, CLAUDE_PROJECT_DIR: p.root }));
    assert.equal(out.decision, "deny");
  });
  it("a session that does not own the run gets {}", () => {
    assert.equal(run(["--env", "gemini-cli"], payload()), "{}");
  });
});

describe("Antigravity (Stop)", () => {
  const cid = "6737e363-ea15-40ca-8846-8aed02f73388";
  const payload = (extra = {}) => ({ conversationId: cid, workspacePaths: [p.root], transcriptPath: p.writeAntigravity(cid, []),
    artifactDirectoryPath: "/x", modelName: "auto", lastUserInput: "go", hookEventName: "Stop", cwd: p.root,
    executionNum: 1, terminationReason: "NO_TOOL_CALL", error: "", fullyIdle: true, continuationActive: false, ...extra });
  beforeEach(() => {
    p.writeAntigravity(cid, [aUser(at(minutes(1)), 0), aModel(at(minutes(2)), 1)]);
    p.register({ id: cid, provider: "antigravity" });
  });
  it("continues with decision: continue; {} lets it stop", () => {
    const out = JSON.parse(run(["--env", "antigravity"], payload()));
    assert.equal(out.decision, "continue");
    assert.ok(out.reason.includes("open criteria"));
    p.writeState({ status: "DONE" });
    fs.writeFileSync(path.join(p.state, "DONE.md"), "- [x] D1 — x | verify: by hand | attempts: 0\n");
    assert.match(JSON.parse(run(["--env", "antigravity"], payload())).reason, /no "What was done" section/);
    fs.writeFileSync(path.join(p.state, "REPORT.md"), "# Report\n\n## What was done\n\nD1 built: x.ts with the parser and its tests, by hand check.\n");
    assert.equal(run(["--env", "antigravity"], payload()), "{}");
  });
  it("is recognised from the camelCase payload", () => {
    assert.equal(JSON.parse(run([], payload())).decision, "continue");
  });
  it("never prolongs a cancel, an error, a platform limit, or a turn with background work", () => {
    for (const terminationReason of ["USER_CANCELED", "ERROR", "MAX_TOKEN_BUDGET_EXCEEDED", "MAX_INVOCATIONS", "MAX_FORCED_INVOCATIONS"]) {
      assert.equal(run(["--env", "antigravity"], payload({ terminationReason })), "{}", terminationReason);
    }
    assert.equal(run(["--env", "antigravity"], payload({ fullyIdle: false })), "{}");
    assert.ok(!fs.existsSync(path.join(p.state, ".hook_count"))); // those turns are not counted either
  });
  it("remembers where the transcript is, for the usage log", () => {
    run(["--env", "antigravity"], payload());
    assert.ok(p.meta().sessions[0].transcript.endsWith("transcript.jsonl"));
  });
});

describe("Codex (Stop)", () => {
  const tid = "019a8f3c-1111-7222-8333-444444444444";
  const payload = (extra = {}) => ({ session_id: tid, turn_id: "t-1", transcript_path: p.writeCodex(tid, []), cwd: p.root,
    hook_event_name: "Stop", model: "gpt-5.5-codex", permission_mode: "default", stop_hook_active: false,
    last_assistant_message: "done", ...extra });
  it("keeps going with decision: block; {} lets it stop", () => {
    p.writeCodex(tid, [cMeta(tid), cTurn(at(minutes(1))), cTokens(at(minutes(1)), { input: 100, output: 10 })]);
    p.register({ id: tid, provider: "codex" });
    const out = JSON.parse(run(["--env", "codex"], payload()));
    assert.equal(out.decision, "block");
    assert.ok(out.reason.length > 0 && out.reason.includes("open criteria"));
    p.writeState({ status: "BLOCKED" });
    assert.equal(run(["--env", "codex"], payload()), "{}");
  });
  it("is recognised from turn_id when --env is missing", () => {
    p.register({ id: tid, provider: "codex" });
    assert.equal(JSON.parse(run([], payload())).decision, "block");
  });
  it("binds the session that ran attach without CODEX_THREAD_ID, from its rollout", () => {
    const r = p.run("session.mjs", ["attach"]);
    const line = r.stdout.split("\n")[0];
    assert.match(line, /^smart-long-run attach: /);
    p.writeCodex(tid, [cMeta(tid), { timestamp: at(minutes(1)).toISOString(), type: "event_msg",
      payload: { type: "exec_command_end", stdout: line } }]);
    assert.equal(JSON.parse(run(["--env", "codex"], payload())).decision, "block");
    assert.deepEqual(p.meta().sessions.map((s) => `${s.provider}:${s.id}`), [`codex:${tid}`]);
  });
  it("a thread that does not own the run gets {}", () => {
    assert.equal(run(["--env", "codex"], payload()), "{}");
  });
});

describe("normalize / answer", () => {
  it("one shape for the three payloads", () => {
    const c = stopHook.normalize({ session_id: "a", transcript_path: "/t", cwd: "/w" }, null, {});
    assert.deepEqual([c.env, c.provider, c.sessionId, c.transcript, c.base], ["claude-code", "claude", "a", "/t", "/w"]);
    const g = stopHook.normalize({ hook_event_name: "AfterAgent", cwd: "/w" }, null, { GEMINI_SESSION_ID: "g", GEMINI_PROJECT_DIR: "/proj" });
    assert.deepEqual([g.env, g.provider, g.sessionId, g.base], ["gemini-cli", "gemini", "g", "/proj"]);
    const a = stopHook.normalize({ conversationId: "c", transcriptPath: "/t", workspacePaths: ["/ws"], cwd: "/w", hookEventName: "Stop" }, null, {});
    assert.deepEqual([a.env, a.provider, a.sessionId, a.transcript, a.base, a.pass], ["antigravity", "antigravity", "c", "/t", "/ws", false]);
    const x = stopHook.normalize({ session_id: "x", turn_id: "t", transcript_path: "/t", cwd: "/w", hook_event_name: "Stop" }, null, {});
    assert.deepEqual([x.env, x.provider, x.sessionId, x.transcript, x.base, x.pass], ["codex", "codex", "x", "/t", "/w", false]);
  });
  it("answers in each agent's words", () => {
    assert.deepEqual(JSON.parse(stopHook.answer("claude-code", "r")), { decision: "block", reason: "r" });
    assert.deepEqual(JSON.parse(stopHook.answer("gemini-cli", "r")), { decision: "deny", reason: "r" });
    assert.deepEqual(JSON.parse(stopHook.answer("antigravity", "r")), { decision: "continue", reason: "r" });
    assert.deepEqual(JSON.parse(stopHook.answer("codex", "r")), { decision: "block", reason: "r" });
    assert.deepEqual([stopHook.answer("claude-code"), stopHook.answer("gemini-cli"), stopHook.answer("antigravity"), stopHook.answer("codex")],
      ["", "{}", "{}", "{}"]);
  });
});

describe("closing the run", () => {
  const hook = () => {
    const out = run(["--env", "claude-code"], { session_id: "s1", cwd: p.root });
    return out ? JSON.parse(out) : null;
  };
  beforeEach(() => p.register("s1"));
  const done = (text) => fs.writeFileSync(path.join(p.state, "DONE.md"), text);

  it("every criterion [x] but still IN_PROGRESS: asks for the report twice, then lets go", () => {
    done("- [x] D1 — x | verify: by hand | attempts: 0\n");
    for (let i = 0; i < 2; i++) {
      const out = hook();
      assert.equal(out.decision, "block");
      assert.ok(out.reason.includes("REPORT.md") && out.reason.includes("final status"));
      assert.ok(out.reason.endsWith(stopHook.LAST_MESSAGE), "closing nudges ask for a final message written for the user");
    }
    assert.equal(hook(), null);
  });

  it("DONE with an open criterion is not done", () => {
    p.writeState({ status: "DONE" });
    done("- [x] D1 — x | verify: by hand | attempts: 0\n- [!] D2 — y | verify: by hand | attempts: 1\n");
    for (let i = 0; i < 2; i++) {
      const out = hook();
      assert.ok(out.reason.includes("says DONE but 1 criteria are not passed (D2)"));
      assert.ok(out.reason.includes("PARTIAL or BLOCKED"));
      assert.ok(out.reason.includes("not as a reply to this hook"));
    }
    assert.equal(hook(), null); // said twice; the report shows the same thing
  });

  it("after the total number of forced continuations, progress or not, asks twice for BLOCKED and then sets it itself", () => {
    const env = { LONGRUN_MAX_CONTINUES_TOTAL: "3" };
    const call = () => run(["--env", "claude-code"], { session_id: "s1", cwd: p.root }, env);
    for (let i = 0; i < 3; i++) {
      p.writeState({ phase: `execution-${i}` }); // "progress" every time: the no-progress counter never trips
      assert.ok(call().includes("block"));
    }
    for (let i = 0; i < 2; i++) {
      p.writeState({ phase: `execution-${5 + i}` });
      const out = JSON.parse(call());
      assert.ok(out.reason.includes("3 forced continuations in all") && out.reason.includes("stop_reason: hook_limit"));
    }
    p.writeState({ phase: "execution-9" });
    assert.equal(call(), "");
    const st = fs.readFileSync(path.join(p.state, "STATE.md"), "utf8");
    assert.match(st, /^status: BLOCKED/m);
    assert.match(st, /^stop_reason: hook_limit/m);
    assert.ok(fs.existsSync(path.join(p.state, "REPORT.md")), "the hook writes the report from the records");
  });
});
