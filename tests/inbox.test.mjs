/** Notes from the dashboard to the agent: the store, the delivery paths (hook, stop hook, plan.mjs, briefs) and the server. */
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import * as inbox from "../scripts/inbox.mjs";
import * as inboxHook from "../scripts/inbox-hook.mjs";
import { withNotes } from "../scripts/spawn-hook.mjs";
import { project } from "./helpers.mjs";

let p;
const SID = "sess-main";
const log = () => fs.readFileSync(path.join(p.state, "LOG.md"), "utf8");
const post = (sid = SID, extra = {}) =>
  inboxHook.decide({ session_id: sid, cwd: p.root, hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "ls" }, ...extra }, {}, "claude-code");

beforeEach(() => {
  p = project();
  p.writeState({ phase: "execution" });
  p.register({ id: SID, provider: "claude" });
});
afterEach(() => p.cleanup());

describe("inbox store", () => {
  it("adds numbered notes, refuses empty or oversized ones and runs that ended", () => {
    assert.equal(inbox.add(p.state, "  o CSV pode vir com BOM  ").id, "n1");
    assert.equal(inbox.add(p.state, "use only the stdlib").id, "n2");
    assert.deepEqual(inbox.notes(p.state).map((n) => [n.id, n.text]), [["n1", "o CSV pode vir com BOM"], ["n2", "use only the stdlib"]]);
    assert.throws(() => inbox.add(p.state, "   "), /empty/);
    assert.throws(() => inbox.add(p.state, "x".repeat(inbox.MAX_TEXT + 1)), /longer/);
    p.writeState({ status: "DONE" });
    assert.throws(() => inbox.add(p.state, "late"), /follow-up/);
    for (const status of ["WAITING_USER", "PAUSED"]) {
      p.writeState({ status });
      assert.ok(inbox.add(p.state, `while ${status}`).id);
    }
  });

  it("skips a half-written line instead of failing", () => {
    inbox.add(p.state, "first");
    fs.appendFileSync(path.join(p.state, inbox.INBOX), '{"type":"note","id":"n2","te');
    assert.deepEqual(inbox.notes(p.state).map((n) => n.id), ["n1"]);
  });

  it("cancels a pending note, never one the agent already received", () => {
    inbox.add(p.state, "a");
    inbox.add(p.state, "b");
    assert.equal(inbox.cancel(p.state, "n1"), true);
    assert.equal(inbox.cancel(p.state, "n1"), false);
    inbox.deliver(p.state, SID, "plan");
    assert.throws(() => inbox.cancel(p.state, "n2"), /already delivered/);
    assert.throws(() => inbox.cancel(p.state, "n9"), /no note/);
    assert.deepEqual(inbox.pending(p.state, "another-session").map((n) => n.id), ["n2"], "a cancelled note never reaches anyone");
  });
});

describe("delivery", () => {
  it("delivers once per session, logs it, and frames it as extra context that never changes the contract", () => {
    inbox.add(p.state, "o CSV pode vir com BOM");
    const text = inbox.deliver(p.state, SID, "hook");
    assert.match(text, /\[note n1\]/);
    assert.match(text, /does not change the approved contract/);
    assert.match(text, /follow the contract and leave it for the report as a follow-up/);
    assert.match(text, /> o CSV pode vir com BOM/);
    assert.equal(inbox.deliver(p.state, SID, "plan"), "", "the same session never gets it twice");
    assert.match(log(), /note n1 from the user \(dashboard\) — delivered via hook\n> o CSV pode vir com BOM/);
    // a new session attached to the same run (after /clear, on resume) gets every note once
    assert.match(inbox.deliver(p.state, "sess-after-clear", "plan"), /\[note n1\]/);
    assert.equal(inbox.deliver(p.state, "sess-after-clear", "hook"), "");
  });

  it("an unknown session only gets what no main session received", () => {
    inbox.add(p.state, "a");
    inbox.deliver(p.state, SID, "hook");
    inbox.add(p.state, "b");
    assert.deepEqual(inbox.pending(p.state, null).map((n) => n.id), ["n2"]);
  });

  it("holds notes while the run waits for the user or is paused, and delivers them when it continues", () => {
    p.writeState({ status: "WAITING_USER" });
    inbox.add(p.state, "answer later");
    assert.equal(inbox.deliver(p.state, SID, "hook"), "");
    assert.equal(post(), "");
    p.writeState({ status: "PAUSED" });
    assert.equal(inbox.deliver(p.state, SID, "plan"), "");
    p.writeState({ status: "IN_PROGRESS" });
    assert.match(post(), /answer later/);
  });

  it("PostToolUse hook: only the main session that owns the run, never a subagent or another session", () => {
    assert.equal(post(), "", "no inbox: nothing to do");
    inbox.add(p.state, "check the BOM");
    assert.equal(post(SID, { agent_id: "a1" }), "");
    assert.equal(post("someone-else"), "");
    assert.match(post(), /check the BOM/);
    assert.equal(post(), "");
    const out = JSON.parse(inboxHook.answer("hello"));
    assert.deepEqual(out, { hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: "hello" } });
    assert.equal(inboxHook.answer(""), "");
  });

  it("the installed hook script prints the agent's JSON (Claude Code) and nothing on a broken payload", () => {
    inbox.add(p.state, "via the script");
    const payload = JSON.stringify({ session_id: SID, cwd: p.root, hook_event_name: "PostToolUse", tool_name: "Read", tool_input: {} });
    const r = p.run("inbox-hook.mjs", ["--env", "claude-code"], { input: payload });
    assert.equal(r.status, 0, r.stderr);
    assert.match(JSON.parse(r.stdout).hookSpecificOutput.additionalContext, /via the script/);
    const bad = p.run("inbox-hook.mjs", ["--env", "claude-code"], { input: "not json" });
    assert.deepEqual([bad.status, bad.stdout], [0, ""]);
  });

  it("the stop hook adds pending notes to a continuation it already decided, never continues for them alone", () => {
    p.register("s1");
    inbox.add(p.state, "remember the BOM");
    const payload = JSON.stringify({ session_id: "s1", transcript_path: "/nope.jsonl", cwd: p.root, hook_event_name: "Stop" });
    const out = JSON.parse(p.run("stop-hook.mjs", ["--env", "claude-code"], { input: payload }).stdout);
    assert.equal(out.decision, "block");
    assert.match(out.reason, /open criteria[\s\S]*\[note n1\][\s\S]*remember the BOM/);
    // waiting for the user: the hook lets it stop and the note stays pending
    inbox.add(p.state, "second");
    p.writeState({ status: "WAITING_USER" });
    assert.equal(p.run("stop-hook.mjs", ["--env", "claude-code"], { input: payload }).stdout.trim(), "");
    assert.deepEqual(inbox.pending(p.state, "s1").map((n) => n.id), ["n2"]);
  });
});

describe("subagents", () => {
  const PLAN = "# Plan\n\n## Stage 1 — build (sequential)\n\n- [ ] T1.1 Parser | criteria: D1 | files: src/p.py\n";

  it("plan.mjs briefs carry every note not cancelled, marked so the spawn hook does not add them again", () => {
    fs.writeFileSync(path.join(p.state, "PLAN.md"), PLAN);
    inbox.add(p.state, "keep\nit short");
    inbox.add(p.state, "dropped");
    inbox.cancel(p.state, "n2");
    const r = p.run("plan.mjs", [p.state, "brief", "T1.1"]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Notes from the user[^\n]*\n {2}\[note n1\] keep \/ it short/);
    assert.doesNotMatch(r.stdout, /dropped/);
    assert.deepEqual(inbox.missingFrom(p.state, r.stdout), []);
  });

  it("plan.mjs start/done print the notes this session has not received", () => {
    fs.writeFileSync(path.join(p.state, "PLAN.md"), PLAN);
    inbox.add(p.state, "use pathlib");
    const r = p.run("plan.mjs", [p.state, "start", "T1.1"], { env: { CLAUDE_CODE_SESSION_ID: SID } });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /\[note n1\][\s\S]*use pathlib/);
    assert.equal(inbox.notes(p.state)[0].delivered.via, "plan");
    const again = p.run("plan.mjs", [p.state, "done", "T1.1", "--summary", "parser built with pathlib", "--files", "src/p.py"], { env: { CLAUDE_CODE_SESSION_ID: SID } });
    assert.doesNotMatch(again.stdout, /\[note n1\]/);
  });

  it("spawn hook (Claude Code) appends missing notes to a spawn's prompt — never to the verifier's", () => {
    const call = (input, extra = {}) => withNotes({ session_id: SID, cwd: p.root, hook_event_name: "PreToolUse", tool_name: "Agent", tool_input: input, ...extra }, {}, "claude-code");
    assert.equal(call({ description: "[explore] map it", prompt: "look" }), null, "no notes: input untouched");
    inbox.add(p.state, "the API is v2");
    const upd = call({ description: "[explore] map it", prompt: "look", model: "haiku" });
    assert.equal(upd.model, "haiku");
    assert.match(upd.prompt, /^look\n\n[\s\S]*\[note n1\][\s\S]*the API is v2/);
    assert.equal(inbox.notes(p.state)[0].deliveries.at(-1).via, "spawn");
    assert.equal(inbox.notes(p.state)[0].delivered, null, "a brief is not the main session");
    assert.equal(call({ description: "T1.1", prompt: "brief … [note n1] the API is v2" }), null, "already carried");
    assert.equal(call({ description: "independent verifier", prompt: "judge" }), null);
    assert.equal(call({ description: "x", prompt: "y" }, { agent_id: "sub" }), null);
  });
});

describe("report", () => {
  it("lists each note, where it went and what the agent logged it did with it", async () => {
    const { build } = await import("../scripts/report.mjs");
    inbox.add(p.state, "BOM");
    inbox.add(p.state, "dropped");
    inbox.cancel(p.state, "n2");
    inbox.add(p.state, "Excel too");
    inbox.deliver(p.state, SID, "hook");
    fs.appendFileSync(path.join(p.state, "LOG.md"), "\n## 2026-11-15 12:30 — note n1 handled: applied — parser strips the BOM\n");
    p.writeState({ status: "WAITING_USER" });
    inbox.add(p.state, "never delivered");
    const md = build(p.state);
    assert.match(md, /## Notes from the user/);
    assert.match(md, /\*\*n1\*\*[^\n]*BOM\n {2}- delivered [^\n]*via hook · handled: applied — parser strips the BOM/);
    assert.match(md, /\*\*n3\*\*[^\n]*Excel too\n {2}- delivered[^\n]*no "note handled" entry/);
    assert.match(md, /\*\*n4\*\*[^\n]*\n {2}- not delivered/);
    assert.doesNotMatch(md, /dropped/);
  });
});

describe("dashboard server", () => {
  const request = (port, { method = "POST", pathName, headers = {}, body = "" }) => new Promise((res, rej) => {
    const r = http.request({ host: "127.0.0.1", port, method, path: pathName, headers }, (resp) => {
      let data = "";
      resp.on("data", (c) => { data += c; });
      resp.on("end", () => res({ status: resp.statusCode, body: data }));
    });
    r.on("error", rej);
    r.end(body);
  });

  it("writes notes only from its own page: same origin, the page's token, JSON — and serves them in the snapshot", async () => {
    const { serve } = await import("../scripts/dashboard.mjs");
    const token = "t".repeat(48);
    const server = await new Promise((res) => { const sv = serve(p.root, { port: 0, token, onListen: () => res(sv) }); });
    const port = server.address().port;
    const origin = `http://127.0.0.1:${port}`;
    const ok = { host: `127.0.0.1:${port}`, origin, "content-type": "application/json", "x-longrun-token": token };
    const id = path.basename(p.state);
    const send = (headers, body = { text: "from the page" }, pathName = `/api/inbox?id=${id}`) =>
      request(port, { pathName, headers, body: JSON.stringify(body) });
    try {
      const page = await (await fetch(`${origin}/`)).text();
      assert.match(page, new RegExp(`content="${token}"`), "the page carries the token");
      assert.equal((await send({ ...ok, origin: "http://evil.example" })).status, 403);
      assert.equal((await send({ ...ok, "x-longrun-token": "x".repeat(48) })).status, 403);
      const { "x-longrun-token": _t, ...noToken } = ok;
      assert.equal((await send(noToken)).status, 403);
      assert.equal((await send({ ...ok, "content-type": "text/plain" })).status, 403);
      assert.equal((await send(ok, { text: "x" }, "/api/inbox?id=nope")).status, 404);
      assert.equal((await send(ok, { text: "  " })).status, 409);
      const big = await request(port, { pathName: `/api/inbox?id=${id}`, headers: ok, body: JSON.stringify({ text: "x".repeat(20_000) }) }).catch(() => ({ status: 413 }));
      assert.equal(big.status, 413);
      const added = await send(ok);
      assert.equal(added.status, 200);
      assert.equal(JSON.parse(added.body).id, "n1");
      const run = await (await fetch(`${origin}/api/run?id=${id}`)).json();
      assert.deepEqual([run.inbox.accepts, run.inbox.live, run.inbox.notes.map((n) => n.text)], [true, true, ["from the page"]]);
      assert.equal((await send(ok, { note: "n1" }, `/api/inbox/cancel?id=${id}`)).status, 200);
      assert.ok(inbox.notes(p.state)[0].cancelled);
    } finally {
      server.closeAllConnections?.();
      await new Promise((r) => server.close(r));
    }
  });
});
