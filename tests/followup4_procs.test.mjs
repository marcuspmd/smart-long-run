/** D65: procs.mjs ignores zombies and sees a group whose leader is gone. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { after, before, describe, it } from "node:test";
import { identity, liveProcs, readProcs } from "../scripts/procs.mjs";
import { SCRIPTS, project } from "./helpers.mjs";

let p;
let parent = null;
let leader = null;
before(() => { p = project(); p.writeState({ status: "PARTIAL" }); });
after(() => {
  if (leader) { try { process.kill(-leader, "SIGKILL"); } catch {} }
  if (parent) { try { process.kill(parent, "SIGKILL"); } catch {} }
  p.cleanup();
});
const sleep = (ms) => spawnSync("node", ["-e", `setTimeout(()=>{},${ms})`]);
const stat = (pid) => String(spawnSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" }).stdout).trim();
const procs = (...a) => spawnSync("node", [path.join(SCRIPTS, "procs.mjs"), p.state, ...a], { encoding: "utf8" });
const skip = process.platform === "win32";

describe("procs: zombie and group (D65)", () => {
  it("a zombie is not alive: list hides it, stop --all exits 0", { skip }, () => {
    const pidFile = path.join(p.state, "z.pid");
    const c = spawn("sh", ["-c", `sleep 0.2 & echo $! > ${pidFile}; exec sleep 30`], { stdio: "ignore", detached: true });
    parent = c.pid;
    for (let i = 0; i < 40 && !fs.existsSync(pidFile); i++) sleep(100);
    const z = Number(fs.readFileSync(pidFile, "utf8"));
    for (let i = 0; i < 40 && !stat(z).startsWith("Z"); i++) sleep(100);
    assert.ok(stat(z).startsWith("Z"), `expected zombie, got "${stat(z)}"`);
    fs.writeFileSync(path.join(p.state, "procs.json"), JSON.stringify([{ pid: z, name: "zomb", cmd: "sleep", lstart: identity(z) || null }]));
    assert.deepEqual(liveProcs(p.state), []);
    assert.match(procs("list").stdout, /no live/);
    const s = procs("stop", "--all");
    assert.equal(s.status, 0, s.stderr);
    assert.ok(readProcs(p.state)[0].stale);
    process.kill(parent, "SIGKILL"); parent = null;
  });

  it("leader gone, child alive in the group: counts as alive, stop --all kills the group", { skip }, () => {
    fs.writeFileSync(path.join(p.state, "procs.json"), "[]");
    const r = procs("start", "--name", "grp", "--", "sh", "-c", "(trap '' TERM; sleep 30) & exit 0");
    assert.equal(r.status, 0, r.stderr);
    leader = Number(r.stdout.trim());
    for (let i = 0; i < 40 && stat(leader) && !stat(leader).startsWith("Z"); i++) sleep(100);
    const l = liveProcs(p.state);
    assert.equal(l.length, 1);
    assert.equal(l[0].group_only, true);
    assert.match(procs("list").stdout, /group: leader exited/);
    const s = procs("stop", "--all");
    assert.equal(s.status, 0, s.stderr);
    assert.ok(readProcs(p.state)[0].stopped);
    assert.deepEqual(liveProcs(p.state), []);
    // the group holds no live member: a zombie left behind where PID 1 does not reap (some containers) is dead
    const members = String(spawnSync("ps", ["-A", "-o", "pgid=,stat="], { encoding: "utf8" }).stdout).split("\n")
      .map((l) => l.trim().split(/\s+/)).filter(([g, st]) => Number(g) === leader && st && !st.startsWith("Z"));
    assert.equal(members.length, 0, "group empty");
  });
});
