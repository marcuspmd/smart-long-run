/** MCP server: stateless (2026-07-28) and handshake clients, runs as tasks, notes, and the gate as a form. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import * as inbox from "../scripts/inbox.mjs";
import { Server, STATELESS_VERSION, TASKS_EXT, formSchema, normalizeQuestions } from "../scripts/mcp-server.mjs";
import { spawnSync } from "node:child_process";
import { describe as envDescribe } from "../scripts/env.mjs";
import { SCRIPTS, project } from "./helpers.mjs";

let p;
let sent;
let srv;
let n;
const call = (method, params = {}) => srv.handle({ jsonrpc: "2.0", id: ++n, method, params });
const meta = { "io.modelcontextprotocol/protocolVersion": STATELESS_VERSION, "io.modelcontextprotocol/clientCapabilities": { elicitation: {} } };
const tool = (name, args, extra = {}) => call("tools/call", { name, arguments: args, ...extra });
const read = (f) => fs.readFileSync(path.join(p.state, f), "utf8");
const QS = [{ id: "db", question: "Which database?", options: ["Postgres", "SQLite"] }];

beforeEach(() => {
  p = project();
  p.writeState({ phase: "contract" });
  sent = [];
  n = 0;
  srv = new Server({ root: p.root, send: (m) => sent.push(m) });
});
afterEach(() => p.cleanup());

describe("protocol", () => {
  it("answers initialize and ping for handshake clients, without offering the stateless version", async () => {
    const r = await call("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } });
    assert.equal(r.result.protocolVersion, "2025-06-18");
    assert.equal(r.result.serverInfo.name, "smart-long-run");
    assert.deepEqual((await call("ping")).result, {});
    const unknown = await call("initialize", { protocolVersion: "1999-01-01" });
    assert.equal(unknown.result.protocolVersion, "2025-11-25");
  });

  it("describes itself with server/discover: versions, tools, the tasks extension", async () => {
    const r = (await call("server/discover", { _meta: meta })).result;
    assert.ok(r.supportedVersions.includes(STATELESS_VERSION));
    assert.ok(r.capabilities.tools);
    assert.ok(r.capabilities.extensions[TASKS_EXT]);
    const tools = (await call("tools/list", { _meta: meta })).result.tools.map((t) => t.name);
    assert.deepEqual(tools, ["longrun_status", "longrun_note", "longrun_gate"]);
  });

  it("returns JSON-RPC errors for unknown methods and bad messages, nothing for notifications", async () => {
    assert.equal((await call("nope")).error.code, -32601);
    assert.equal((await srv.handle({ id: 1, method: "ping" })).error.code, -32600);
    assert.equal(await srv.handle({ jsonrpc: "2.0", method: "notifications/initialized" }), null);
  });
});

describe("runs as tasks", () => {
  it("maps the run status to a task and finds runs by slug", async () => {
    const t = (await call("tasks/get", { taskId: "longrun:fixture" })).result.task;
    assert.equal(t.taskId, "longrun:fixture");
    assert.equal(t.status, "working");
    assert.match(t.statusMessage, /IN_PROGRESS · phase contract · criteria 0\/1 passed/);
    for (const [status, want] of [["WAITING_USER", "input_required"], ["PAUSED", "input_required"], ["DONE", "completed"], ["BLOCKED", "failed"]]) {
      p.writeState({ status });
      assert.equal((await call("tasks/get", { taskId: "fixture" })).result.task.status, want);
    }
    assert.match((await call("tasks/get", { taskId: "other" })).error.message, /no run "other"/);
    assert.equal((await call("tasks/list")).result.tasks.length, 1);
  });

  it("gives the report only once the run ended, and never cancels a run", async () => {
    assert.match((await call("tasks/result", { taskId: "fixture" })).error.message, /still working/);
    p.writeState({ status: "DONE" });
    fs.writeFileSync(path.join(p.state, "REPORT.md"), "# Report\nall green\n");
    assert.match((await call("tasks/result", { taskId: "fixture" })).result.content[0].text, /all green/);
    assert.match((await call("tasks/cancel", { taskId: "fixture" })).error.message, /not cancelled from MCP/);
  });

  it("turns tasks/update and longrun_note into dashboard notes, refused once the run ended", async () => {
    const r = (await call("tasks/update", { taskId: "fixture", input: { note: "o CSV pode vir com BOM" } })).result;
    assert.equal(r.note.id, "n1");
    const t = (await tool("longrun_note", { text: "use only the stdlib" })).result;
    assert.equal(t.structuredContent.id, "n2");
    assert.deepEqual(inbox.notes(p.state).map((x) => x.text), ["o CSV pode vir com BOM", "use only the stdlib"]);
    p.writeState({ status: "DONE" });
    assert.match((await tool("longrun_note", { text: "late" })).error.message, /follow-up/);
  });

  it("finds per-run folders by slug", async () => {
    fs.rmSync(path.join(p.state, "STATE.md"));
    for (const slug of ["coupons", "csv-report"]) {
      fs.mkdirSync(path.join(p.state, slug));
      fs.writeFileSync(path.join(p.state, slug, "STATE.md"), `# State\n\nrun: ${slug}\nphase: execution\nstatus: ${slug === "coupons" ? "DONE" : "IN_PROGRESS"}\n`);
    }
    assert.deepEqual((await call("tasks/list")).result.tasks.map((t) => [t.taskId, t.status]),
      [["longrun:coupons", "completed"], ["longrun:csv-report", "working"]]);
    assert.equal((await tool("longrun_status", { run: "coupons" })).result.structuredContent.status, "DONE");
  });

  it("longrun_status: one run or all of them", async () => {
    const one = (await tool("longrun_status", {})).result;
    assert.equal(one.structuredContent.status, "IN_PROGRESS");
    assert.equal(one.structuredContent.open[0].id, "D1");
    const all = (await tool("longrun_status", { all: true })).result;
    assert.equal(all.structuredContent.runs.length, 1);
  });
});

describe("longrun_gate", () => {
  it("2026-07-28: asks with input_required, records the answers on the retry and seals the gate", async () => {
    const args = { kind: "contract", summary: "R1 coupons; D1 npm test", questions: QS };
    const first = (await tool("longrun_gate", args, { _meta: meta })).result;
    assert.equal(first.resultType, "input_required");
    const ask = first.inputRequests.gate;
    assert.equal(ask.method, "elicitation/create");
    assert.deepEqual(ask.params.requestedSchema.required, ["db", "approve"]);
    assert.match(ask.params.message, /contract gate[\s\S]*R1 coupons/);
    assert.match(read("STATE.md"), /^gate: pending/m); // nothing recorded before the user answers

    const content = { db: "SQLite", approve: ask.params.requestedSchema.properties.approve.enum[0], comment: "keep it small" };
    const second = (await tool("longrun_gate", args, { _meta: meta, inputResponses: { gate: { action: "accept", content } } })).result;
    assert.equal(second.structuredContent.approved, true);
    assert.match(read("STATE.md"), /^gate: approved/m);
    assert.match(read("LOG.md"), /gate: approved \(MCP form\)\n- Which database\? → SQLite[\s\S]*Comment: keep it small/);
    assert.equal(JSON.parse(read("gate.jsonl").trim()).answers.db, "SQLite");
  });

  it("asks handshake clients that declared elicitation with a server→client request", async () => {
    await call("initialize", { protocolVersion: "2025-06-18", capabilities: { elicitation: {} } });
    const pending = tool("longrun_gate", { kind: "decision", summary: "drop the legacy table", questions: [{ id: "go", question: "Drop it?", options: ["Yes", "No"] }] });
    await new Promise((r) => setImmediate(r));
    const req = sent.find((m) => m.method === "elicitation/create");
    assert.ok(req, "no elicitation request sent");
    assert.equal(req.params.mode, undefined); // 2025-06-18 has no mode field
    await srv.handle({ jsonrpc: "2.0", id: req.id, result: { action: "accept", content: { go: "No" } } });
    const r = (await pending).result;
    assert.equal(r.structuredContent.answers.go, "No");
    assert.match(read("LOG.md"), /decision answered \(MCP form\)\n- Drop it\? → No/);
    assert.match(read("STATE.md"), /^gate: pending/m); // a decision never touches the gate
  });

  it("without forms: lists the questions, then records answers relayed by the agent", async () => {
    await call("initialize", { protocolVersion: "2025-06-18", capabilities: {} });
    const r = (await tool("longrun_gate", { kind: "contract", questions: QS })).result;
    assert.equal(r.structuredContent.action, "ask_in_session");
    assert.match(r.content[0].text, /db: Which database\? \[Postgres \(recommended\) \| SQLite\][\s\S]*approve:/);
    const done = (await tool("longrun_gate", { kind: "contract", questions: QS, answers: { db: "Postgres", approve: "Approve — start the work" } })).result;
    assert.equal(done.structuredContent.approved, true);
    assert.match(read("LOG.md"), /gate: approved \(relayed by the agent\)/);
  });

  it("a declined form or a change request leaves the gate open", async () => {
    const args = { kind: "contract", questions: QS };
    await tool("longrun_gate", args, { _meta: meta, inputResponses: { gate: { action: "decline" } } });
    assert.match(read("LOG.md"), /contract gate form declined by the user/);
    const r = (await tool("longrun_gate", args, { _meta: meta, inputResponses: { gate: { action: "accept",
      content: { db: "SQLite", approve: "Change something (say what in the comment)", comment: "add D9" } } } })).result;
    assert.equal(r.structuredContent.approved, false);
    assert.match(read("STATE.md"), /^gate: pending/m);
    assert.match(read("LOG.md"), /gate: changes requested/);
  });

  it("validates questions and answers", async () => {
    assert.throws(() => normalizeQuestions(Array(5).fill({ question: "x" })), /at most 4/);
    assert.throws(() => normalizeQuestions([{ question: "x", options: ["only"] }]), /single option/);
    assert.throws(() => normalizeQuestions([{ question: "a", id: "x" }, { question: "b", id: "x" }]), /duplicate/);
    assert.deepEqual(normalizeQuestions([], { allowEmpty: true }), []);
    const s = formSchema(normalizeQuestions([{ question: "Name?" }, { question: "Pick", options: ["A", { label: "B", description: "bee" }], recommended: "B" }]), "decision");
    assert.deepEqual(s.properties.q1, { type: "string", title: "Name?" });
    assert.equal(s.properties.q2.default, "B");
    assert.deepEqual(s.properties.q2.enumNames, ["A", "B (recommended)"]);
    assert.equal(s.properties.approve, undefined);
    const bad = await tool("longrun_gate", { kind: "contract", questions: QS, answers: { db: "MySQL" } });
    assert.match(bad.error.message, /not one of its options/);
  });
});

describe("install-mcp.sh", () => {
  it("registers the server in .mcp.json next to other servers, env.mjs names longrun_gate, uninstall removes only ours", () => {
    const f = path.join(p.root, ".mcp.json");
    fs.writeFileSync(f, JSON.stringify({ mcpServers: { other: { command: "x" } } }));
    const run = (...a) => spawnSync("bash", [path.join(SCRIPTS, "install-mcp.sh"), "--env", "claude-code", ...a], { cwd: p.root, encoding: "utf8" });
    assert.equal(run().status, 0);
    const cfg = JSON.parse(fs.readFileSync(f, "utf8"));
    assert.ok(cfg.mcpServers.other);
    assert.ok(cfg.mcpServers["smart-long-run"].args[0].endsWith("mcp-server.mjs"));
    assert.match(envDescribe(p.root, { CLAUDECODE: "1" }).questions, /^the smart-long-run MCP tool longrun_gate/);
    assert.equal(run("--uninstall").status, 0);
    assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(f, "utf8")).mcpServers), ["other"]);
    assert.match(envDescribe(p.root, { CLAUDECODE: "1" }).questions, /^AskUserQuestion/);
    fs.writeFileSync(f, JSON.stringify({ mcpServers: { "smart-long-run": { command: "python", args: ["theirs.py"] } } }));
    assert.match(run().stdout, /not ours/);
  });
});

describe("stdio", () => {
  it("serves newline-delimited JSON-RPC over stdin/stdout", async () => {
    const child = spawn(process.execPath, [path.join(SCRIPTS, "mcp-server.mjs"), "--project", p.root], { stdio: ["pipe", "pipe", "inherit"] });
    let out = "";
    child.stdout.on("data", (b) => (out += b));
    const lines = [
      { jsonrpc: "2.0", id: 1, method: "server/discover", params: { _meta: meta } },
      "not json",
      { jsonrpc: "2.0", id: 2, method: "tools/call", params: { _meta: meta, name: "longrun_status", arguments: {} } },
    ];
    child.stdin.end(lines.map((l) => (typeof l === "string" ? l : JSON.stringify(l))).join("\n") + "\n");
    await new Promise((r) => child.on("close", r));
    const msgs = out.trim().split("\n").map((l) => JSON.parse(l));
    assert.equal(msgs.length, 3);
    assert.ok(msgs.find((m) => m.id === 1).result.supportedVersions);
    assert.equal(msgs.find((m) => m.error)?.error.code, -32700);
    assert.equal(msgs.find((m) => m.id === 2).result.structuredContent.status, "IN_PROGRESS");
  });
});
