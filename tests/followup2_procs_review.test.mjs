/** D50: pid identity, argument quoting, bounded stop-hook hold. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, beforeEach, describe, it } from "node:test";
import { liveProcs, readProcs } from "../scripts/procs.mjs";
import { SCRIPTS, project } from "./helpers.mjs";

let p;
const pids = [];
beforeEach(() => { p = project(); p.writeState({ status: "PARTIAL" }); p.register("s1"); });
afterEach(() => {
  spawnSync("node", [path.join(SCRIPTS, "procs.mjs"), p.state, "stop", "--all"]);
  for (const pid of pids.splice(0)) { try { process.kill(-pid, "SIGKILL"); } catch {} try { process.kill(pid, "SIGKILL"); } catch {} }
  p.cleanup();
});
const procs = (...a) => spawnSync("node", [path.join(SCRIPTS, "procs.mjs"), p.state, ...a], { encoding: "utf8" });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const isUp = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const startOne = (...cmd) => { const r = procs("start", "--", ...cmd); assert.equal(r.status, 0, r.stderr); const pid = Number(r.stdout.trim()); pids.push(pid); return pid; };
const hook = () => {
  const r = p.run("stop-hook.mjs", ["--env", "claude-code"], { input: JSON.stringify({ session_id: "s1", transcript_path: "/nope.jsonl", cwd: p.root, hook_event_name: "Stop" }) });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};

describe("procs review (D50)", () => {
  it("records lstart; a tampered identity is not live and is never killed", { skip: process.platform === "win32" }, () => {
    const pid = startOne("sleep", "30");
    assert.ok(readProcs(p.state)[0].lstart, "identity recorded");
    assert.equal(liveProcs(p.state).length, 1);
    const f = path.join(p.state, "procs.json");
    const list = JSON.parse(fs.readFileSync(f, "utf8"));
    list[0].lstart = "Mon Jan  1 00:00:00 1990";
    fs.writeFileSync(f, JSON.stringify(list));
    assert.equal(liveProcs(p.state).length, 0);
    procs("stop", "--all");
    assert.ok(isUp(pid), "reused pid must survive");
    assert.equal(readProcs(p.state)[0].stale, true);
  });

  it("multi-argument start keeps quoting (node -e)", async () => {
    const pid = startOne("node", "-e", "setInterval(()=>{},1000)");
    await wait(400);
    assert.ok(isUp(pid));
    assert.equal(liveProcs(p.state).length, 1);
  });

  it("single argument still goes through the shell", async () => {
    const pid = startOne("sleep 30 && echo x");
    await wait(200);
    assert.ok(isUp(pid));
  });

  it("stop hook hold gives way after the nudge limit", () => {
    startOne("sleep", "30");
    assert.equal(JSON.parse(hook()).decision, "block");
    assert.equal(JSON.parse(hook()).decision, "block");
    assert.ok(!hook().startsWith("{"), "released after the limit");
  });
});
