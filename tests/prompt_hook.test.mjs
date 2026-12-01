/** UserPromptSubmit: a message after a run ended is linked back to it (gia, billing-e2e-real). */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { describe as envDescribe } from "../scripts/env.mjs";
import { DASHBOARD_RE, dashboardReply, decide, windowMs } from "../scripts/prompt-hook.mjs";
import { findRunning } from "../scripts/open-dashboard.mjs";
import http from "node:http";
import { project } from "./helpers.mjs";

let p;
const ask = (sid, extra = {}) => decide({ session_id: sid, cwd: p.root, hook_event_name: "UserPromptSubmit", prompt: "faça todos os testes", ...extra }, {}, "claude-code");
const age = (d, ms) => {
  const t = new Date(Date.now() - ms);
  fs.utimesSync(path.join(d, "STATE.md"), t, t);
};
const DONE_PARTIAL = "- [x] D1 (R1) — a | verify: true | attempts: 0\n- [?] D13 — make test | verify: `make test` exits 0 | attempts: 0\n";

beforeEach(() => {
  p = project();
});
afterEach(() => p.cleanup());

describe("prompt hook", () => {
  it("a new session after /clear is told which run ended, how it stands and how to reopen it — once", () => {
    const d = p.addRun("billing-e2e-real", { status: "PARTIAL", done: DONE_PARTIAL });
    p.registerIn(d, "old-session");
    const ctx = ask("new-session");
    assert.match(ctx, /run "billing-e2e-real" in this project ended PARTIAL/);
    assert.match(ctx, /1\/2 criteria passed; not passed: D13 disputed/);
    assert.match(ctx, /session\.mjs attach .*billing-e2e-real/);
    assert.match(ctx, /references\/follow-up\.md/);
    assert.equal(ask("new-session"), null, "said once per session");
    fs.appendFileSync(path.join(d, "STATE.md"), "\n");
    age(d, 1000);
    assert.ok(ask("new-session"), "said again when the run's state changed");
  });

  it("the session that ran it gets the follow-up reminder after a final status", () => {
    const d = p.addRun("billing-e2e-real", { status: "DONE", done: "- [x] D1 (R1) — a | verify: true | attempts: 0\n" });
    p.registerIn(d, "main");
    assert.match(ask("main"), /this session's run "billing-e2e-real" ended DONE.*follow-up of the run/);
  });

  it("nothing for a run in progress, paused or waiting, an old run, a subagent or a project without runs", () => {
    assert.equal(ask("s"), null, "no run at all");
    const d = p.addRun("r1", { status: "IN_PROGRESS" });
    p.registerIn(d, "main");
    assert.equal(ask("main"), null, "IN_PROGRESS: the stop hook holds it");
    assert.equal(ask("other"), null, "someone else's run in progress");
    for (const st of ["PAUSED", "WAITING_USER"]) {
      fs.writeFileSync(path.join(d, "STATE.md"), fs.readFileSync(path.join(d, "STATE.md"), "utf8").replace(/^status: \S+/m, `status: ${st}`));
      assert.equal(ask(`x-${st}`), null, st);
    }
    const old = p.addRun("old", { status: "DONE" });
    age(old, 3 * 86_400_000);
    age(d, 3 * 86_400_000);
    assert.equal(ask("late"), null, "ended days ago: outside the window");
    const fresh = p.addRun("fresh", { status: "PARTIAL" });
    assert.equal(ask("sub", { agent_id: "a1" }), null, "a subagent's prompt");
    assert.ok(ask("late2"), "a fresh one is offered");
    p.write(".ai/long-run.yml", 'limits:\n  followup_window: "none"\n');
    assert.equal(ask("late3"), null, "turned off in config");
    assert.ok(fresh);
  });

  it("a run in progress elsewhere does not hide the one that just ended", () => {
    const ended = p.addRun("ended", { status: "PARTIAL" });
    age(ended, 60_000);
    p.registerIn(p.addRun("busy", { status: "IN_PROGRESS" }), "other");
    assert.match(ask("new"), /run "ended"/);
  });

  it("window parsing", () => {
    assert.equal(windowMs("24h"), 24 * 3600_000);
    assert.equal(windowMs("90m"), 90 * 60_000);
    assert.equal(windowMs("2d"), 2 * 86_400_000);
    assert.equal(windowMs(6), 6 * 3600_000);
    assert.equal(windowMs("none"), null);
    assert.equal(windowMs(undefined), 24 * 3600_000);
  });

  it("install-hook.sh adds it on UserPromptSubmit (Claude Code), and env.mjs notices when it is missing", () => {
    assert.equal(p.run("install-hook.sh", ["--env", "claude-code"]).status, 0);
    const s = JSON.parse(p.read(".claude/settings.local.json"));
    assert.equal(s.hooks.UserPromptSubmit.length, 1);
    assert.match(s.hooks.UserPromptSubmit[0].hooks[0].command, /prompt-hook\.mjs.*--env claude-code/);
    assert.ok(!envDescribe(p.root, { LONGRUN_ENV: "claude-code" }).warnings.some((w) => /follow-up hook/.test(w)));
    delete s.hooks.UserPromptSubmit;
    p.write(".claude/settings.local.json", JSON.stringify(s));
    assert.ok(envDescribe(p.root, { LONGRUN_ENV: "claude-code" }).warnings.some((w) => /follow-up hook \(UserPromptSubmit\) is NOT installed/.test(w)));
    p.run("install-hook.sh", ["--env", "claude-code", "--uninstall"]);
    assert.ok(!("hooks" in JSON.parse(p.read(".claude/settings.local.json"))));
  });

  it("the CLI prints the hook JSON with the context, and nothing when there is none", () => {
    const d = p.addRun("r", { status: "PARTIAL" });
    assert.ok(d);
    const r = p.run("prompt-hook.mjs", ["--env", "claude-code"], { input: JSON.stringify({ session_id: "n", cwd: p.root, hook_event_name: "UserPromptSubmit" }) });
    assert.equal(r.status, 0);
    const out = JSON.parse(r.stdout);
    assert.equal(out.hookSpecificOutput.hookEventName, "UserPromptSubmit");
    assert.match(out.hookSpecificOutput.additionalContext, /ended PARTIAL/);
    const none = p.run("prompt-hook.mjs", ["--env", "claude-code"], { input: "not json" });
    assert.deepEqual([none.status, none.stdout], [0, ""]);
  });
});

describe("dashboard command", () => {
  it("only the bare command opens the dashboard; anything after it is a real request", () => {
    for (const ok of ["/smart-long-run dashboard", "  /long-run dashboard ", "/long-run-dashboard", "/Smart-Long-Run Dashboard"]) assert.ok(DASHBOARD_RE.test(ok), ok);
    for (const no of ["/smart-long-run dashboard and fix D3", "/smart-long-run", "open the dashboard", "/long-run build the dashboard page", "dashboard"])
      assert.ok(!DASHBOARD_RE.test(no), no);
  });

  it("blocks the prompt (the model never sees it) and tells the user the URL", async () => {
    const seen = [];
    const open = async (root) => (seen.push(root), { url: "http://127.0.0.1:4777/", started: false, error: null });
    const r = await dashboardReply({ session_id: "s", cwd: p.root, prompt: "/smart-long-run dashboard" }, {}, "claude-code", open);
    assert.deepEqual(r, { decision: "block", reason: "smart-long-run: dashboard já estava rodando — aberto no navegador · http://127.0.0.1:4777/" });
    assert.deepEqual(seen, [p.root]);
    const fail = async () => ({ url: null, started: true, error: "no long-run runs found" });
    assert.match((await dashboardReply({ session_id: "s", cwd: p.root, prompt: "/long-run-dashboard" }, {}, "claude-code", fail)).reason, /não consegui abrir o dashboard — no long-run runs found/);
    assert.equal(await dashboardReply({ session_id: "s", cwd: p.root, prompt: "faça os testes" }, {}, "claude-code", open), null);
    assert.equal(await dashboardReply({ session_id: "s", agent_id: "a", cwd: p.root, prompt: "/long-run-dashboard" }, {}, "claude-code", open), null, "never a subagent's prompt");
  });

  it("finds a dashboard already serving this project, not one serving another", async () => {
    const other = path.join(p.tmp, "other");
    const server = http.createServer((req, res) => res.end(JSON.stringify([{ id: "r", dir: path.join(p.root, ".longrun", "r") }])));
    await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
    const port = server.address().port;
    try {
      assert.equal(await findRunning(p.root, { first: port, count: 1 }), port);
      assert.equal(await findRunning(other, { first: port, count: 1 }), null);
    } finally {
      server.close();
    }
  });
});
