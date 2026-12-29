/** D62: procs.mjs stop waits for the whole process group, not only the leader pid. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { after, before, describe, it } from "node:test";
import { readProcs } from "../scripts/procs.mjs";
import { SCRIPTS, project } from "./helpers.mjs";

let p;
let leader = null;
let childPid = null;
before(() => { p = project(); p.writeState({ status: "PARTIAL" }); });
after(() => {
  if (leader) { try { process.kill(-leader, "SIGKILL"); } catch {} try { process.kill(leader, "SIGKILL"); } catch {} }
  if (childPid) { try { process.kill(childPid, "SIGKILL"); } catch {} }
  p.cleanup();
});
// a killed child whose parent already exited is reparented to PID 1; where PID 1 does not reap (some containers) it
// stays a zombie, which kill(pid, 0) still finds: a zombie is dead, as procs.mjs itself counts it
const zombie = (pid) => String(spawnSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" }).stdout).trim().startsWith("Z");
const isUp = (pid) => { try { process.kill(pid, 0); } catch { return false; } return !zombie(pid); };
const sleep = (ms) => spawnSync("node", ["-e", `setTimeout(()=>{},${ms})`]);

describe("procs stop waits for the group (D62)", () => {
  it("leader exits on SIGTERM, child ignores it: stop kills the group before marking stopped", { skip: process.platform === "win32" }, () => {
    const pidFile = path.join(p.state, "child.pid");
    const script = `const {spawn}=require('child_process');const fs=require('fs');
const c=spawn(process.execPath,['-e',"process.on('SIGTERM',()=>{});setInterval(()=>{},1000)"],{stdio:'ignore'});
fs.writeFileSync(${JSON.stringify(pidFile)},String(c.pid));
process.on('SIGTERM',()=>process.exit(0));setInterval(()=>{},1000)`;
    const r = spawnSync("node", [path.join(SCRIPTS, "procs.mjs"), p.state, "start", "--", "node", "-e", script], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    leader = Number(r.stdout.trim());
    for (let i = 0; i < 40 && !fs.existsSync(pidFile); i++) sleep(100);
    sleep(300);
    childPid = Number(fs.readFileSync(pidFile, "utf8"));
    assert.ok(isUp(childPid), "child running before stop");
    const s = spawnSync("node", [path.join(SCRIPTS, "procs.mjs"), p.state, "stop", "--all"], { encoding: "utf8" });
    assert.equal(s.status, 0, s.stderr);
    assert.ok(!isUp(childPid), "group child dead when stop returns");
    assert.ok(readProcs(p.state)[0].stopped);
  });
});
