/** D56: procs.mjs stop waits for death (SIGTERM -> SIGKILL), atomic procs.json, run-dir check, unverified identity. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, beforeEach, describe, it } from "node:test";
import { readProcs } from "../scripts/procs.mjs";
import { SCRIPTS, project } from "./helpers.mjs";

let p;
const pids = [];
beforeEach(() => { p = project(); p.writeState({ status: "PARTIAL" }); });
afterEach(() => {
  spawnSync("node", [path.join(SCRIPTS, "procs.mjs"), p.state, "stop", "--all"]);
  for (const pid of pids.splice(0)) { try { process.kill(-pid, "SIGKILL"); } catch {} try { process.kill(pid, "SIGKILL"); } catch {} }
  p.cleanup();
});
const procs = (a, env = {}) => spawnSync("node", [path.join(SCRIPTS, "procs.mjs"), p.state, ...a], { encoding: "utf8", env: { ...process.env, ...env } });
const isUp = (pid) => { try { process.kill(pid, "0"); return true; } catch { return false; } };

describe("procs follow-up 3 (D56)", () => {
  it("stop kills a process that ignores SIGTERM and marks stopped only then", { skip: process.platform === "win32" }, () => {
    const r = procs(["start", "--", "node", "-e", "process.on('SIGTERM',()=>{});setInterval(()=>{},1000)"]);
    assert.equal(r.status, 0, r.stderr);
    const pid = Number(r.stdout.trim());
    pids.push(pid);
    spawnSync("node", ["-e", "setTimeout(()=>{},400)"]);
    const s = procs(["stop", "--all"]);
    assert.equal(s.status, 0, s.stderr);
    assert.ok(!isUp(pid), "process dead when stop returns");
    assert.ok(readProcs(p.state)[0].stopped);
  });

  it("procs.json is written through a temp file + rename", () => {
    const src = fs.readFileSync(path.join(SCRIPTS, "procs.mjs"), "utf8");
    assert.match(src, /\.tmp-\$\{process\.pid\}/);
    assert.match(src, /renameSync/);
    procs(["start", "--", "sleep 30"]);
    assert.deepEqual(fs.readdirSync(p.state).filter((f) => f.includes(".tmp-")), []);
  });

  it("refuses a directory that is not a run", () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "norun-"));
    try {
      const r = spawnSync("node", [path.join(SCRIPTS, "procs.mjs"), d, "list"], { encoding: "utf8" });
      assert.equal(r.status, 2);
      assert.match(r.stderr, /not a run directory/);
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  });

  it("start without lstart warns identity not verified and records null", () => {
    const r = procs(["start", "--", "sleep 30"], { LONGRUN_PROCS_NO_LSTART: "1" });
    assert.equal(r.status, 0, r.stderr);
    pids.push(Number(r.stdout.trim()));
    assert.match(r.stderr, /identity not verified/);
    assert.equal(readProcs(p.state)[0].lstart, null);
  });
});
