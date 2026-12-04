#!/usr/bin/env node
/**
 * Background processes of a run (a dev server, a watcher, a simulator): started detached, registered in
 * <state_dir>/procs.json so the stop hook can refuse a final status while one is alive and REPORT.md lists it.
 *
 * Usage:  node procs.mjs <state_dir> start [--name x] -- <command …>   (prints the pid; output in <state_dir>/tmp/procs/<name>.log)
 *         node procs.mjs <state_dir> list
 *         node procs.mjs <state_dir> stop [pid…|--all]
 * Node.js 18+, built-in modules only.
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { isFile, isMain, readText } from "./lib.mjs";
import { appendEntry } from "./log.mjs";

const file = (d) => path.join(d, "procs.json");

export function readProcs(d) {
  try {
    const v = JSON.parse(readText(file(d)));
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
const save = (d, list) => {
  const tmp = `${file(d)}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(list, null, 2) + "\n");
  fs.renameSync(tmp, file(d));
};
const sleepMs = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
/** Poll until the leader and its whole group are gone, up to ms. */
const waitGone = (pid, ms) => {
  for (let t = 0; t < ms; t += 50) {
    if (!groupAlive(pid)) return true;
    sleepMs(50);
  }
  return !groupAlive(pid);
};

/** Process start time (`ps -o lstart=`): tells a pid from a later process that reused it. "" when unavailable (win32, failure). */
export function identity(pid) {
  if (process.platform === "win32" || process.env.LONGRUN_PROCS_NO_LSTART === "1") return "";
  try {
    const r = spawnSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8" });
    return r.status === 0 ? String(r.stdout || "").trim() : "";
  } catch {
    return "";
  }
}

const exists = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false; // ESRCH gone; EPERM is somebody else's process, not ours
  }
};
/** Still the process we started: exists, and (when recorded) same start time. */
const ours = (p) => Number.isInteger(p.pid) && exists(p.pid) && (!p.lstart || identity(p.pid) === p.lstart);
/** `ps` state of the pid ("" when gone or unavailable); `Z…` is a zombie: dead, only waiting for its parent to reap it. */
const psStat = (pid) => {
  try {
    const r = spawnSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" });
    return r.status === 0 ? String(r.stdout || "").trim() : "";
  } catch {
    return "";
  }
};
const zombie = (pid) => psStat(pid).startsWith("Z");
/** Some non-zombie process is still in the process group `pgid` (win32: unknown, false). */
const groupMembers = (pgid) => {
  if (process.platform === "win32") return false;
  try {
    const r = spawnSync("ps", ["-A", "-o", "pgid=,stat="], { encoding: "utf8" });
    if (r.status !== 0) return false;
    return String(r.stdout || "").split("\n").some((l) => {
      const m = l.trim().match(/^(\d+)\s+(\S+)/);
      return m && Number(m[1]) === pgid && !m[2].startsWith("Z");
    });
  } catch {
    return false;
  }
};
/** The leader itself is ours and not a zombie. */
const leaderLive = (p) => ours(p) && !zombie(p.pid);
/** The leader exited: its pid is gone, or is our own process left as a zombie. A pid now held by another process is not (D50). */
const leaderExited = (p) => !exists(p.pid) || (zombie(p.pid) && (!p.lstart || identity(p.pid) === p.lstart));
/** Leader exited but a live process remains in its group. */
const groupOnly = (p) => Number.isInteger(p.pid) && !leaderLive(p) && leaderExited(p) && groupMembers(p.pid);
const alive = (p) => leaderLive(p) || groupOnly(p);
/** The leader pid or any live member of its process group is still there. */
const groupAlive = (pid) => (exists(pid) && !zombie(pid)) || groupMembers(pid);

/** Registered, not stopped and still running (group_only: only the group is left, the leader exited). */
export function liveProcs(d) {
  const out = [];
  for (const p of readProcs(d)) {
    if (p.stopped || p.stale) continue;
    if (leaderLive(p)) out.push(p);
    else if (groupOnly(p)) out.push({ ...p, group_only: true });
  }
  return out;
}

export function start(d, cmd, name, argv = null) {
  const n = (name || (argv ? path.basename(argv[0]) : cmd.split(/\s+/)[0]).replace(/[^A-Za-z0-9._-]+/g, "-") || "proc").replace(/[^A-Za-z0-9._-]+/g, "-");
  const dir = path.join(d, "tmp", "procs");
  fs.mkdirSync(dir, { recursive: true });
  const fd = fs.openSync(path.join(dir, `${n}.log`), "a");
  const opts = { detached: true, stdio: ["ignore", fd, fd] };
  const child = argv ? spawn(argv[0], argv.slice(1), opts) : spawn(cmd, { ...opts, shell: true });
  child.on("error", () => {});
  child.unref();
  fs.closeSync(fd);
  let lstart = identity(child.pid);
  for (let i = 0; !lstart && i < 2; i++) {
    sleepMs(100);
    lstart = identity(child.pid);
  }
  if (!lstart) {
    const msg = `identity not verified for ${n} (${child.pid}) — stop will trust the pid`;
    console.error(`procs.mjs: ${msg}`);
    appendEntry(d, `background process: ${msg}`);
  }
  const list = readProcs(d);
  list.push({ pid: child.pid, name: n, cmd, lstart: lstart || null, started: new Date().toISOString() });
  save(d, list);
  appendEntry(d, `background process started: ${n} (${child.pid})`, `\`${cmd}\``);
  return child.pid;
}

export function stop(d, pids = null) {
  const list = readProcs(d);
  const stopped = [];
  const failed = [];
  for (const p of list) {
    if (p.stopped || p.stale || (pids && !pids.includes(p.pid))) continue;
    if (!alive(p)) {
      p.stale = true; // the pid is gone or belongs to another process now: never signal it
      continue;
    }
    const sig = (s) => {
      for (const target of [-p.pid, p.pid]) {
        try {
          process.kill(target, s);
          return;
        } catch {
          /* try the single pid, or it is already gone */
        }
      }
    };
    sig("SIGTERM");
    if (!waitGone(p.pid, 3000)) {
      sig("SIGKILL");
      waitGone(p.pid, 1000);
    }
    if (groupAlive(p.pid)) {
      failed.push(p);
      continue;
    }
    p.stopped = new Date().toISOString();
    stopped.push(p);
    appendEntry(d, `background process stopped: ${p.name} (${p.pid})`);
  }
  save(d, list);
  stopped.failed = failed;
  return stopped;
}

function main(argv) {
  const [d, cmd, ...rest] = argv;
  if (!d) {
    console.error("usage: procs.mjs <state_dir> start [--name x] -- <cmd> | list | stop [pid…|--all]");
    return 2;
  }
  if (!isFile(path.join(d, "STATE.md")) && !isFile(path.join(d, "DONE.md"))) {
    console.error(`procs.mjs: ${d}: not a run directory (no STATE.md)`);
    return 2;
  }
  if (cmd === "start") {
    const i = rest.indexOf("--");
    if (i < 0 || i === rest.length - 1) {
      console.error("procs.mjs start: give the command after --");
      return 2;
    }
    const opts = rest.slice(0, i);
    const ni = opts.indexOf("--name");
    const args = rest.slice(i + 1);
    const nm = ni >= 0 ? opts[ni + 1] : null;
    console.log(args.length > 1 ? start(d, args.join(" "), nm, args) : start(d, args[0], nm));
    return 0;
  }
  if (cmd === "list") {
    const live = liveProcs(d);
    for (const p of live) console.log(`${p.pid}\t${p.name}\t${p.cmd}${p.group_only ? "  (group: leader exited)" : ""}`);
    if (!live.length) console.log("no live background processes");
    return 0;
  }
  if (cmd === "stop") {
    const pids = rest.includes("--all") ? null : rest.map(Number).filter(Number.isInteger);
    if (pids && !pids.length) {
      console.error("procs.mjs stop: give pids or --all");
      return 2;
    }
    const s = stop(d, pids);
    console.log(s.length ? `stopped: ${s.map((p) => `${p.name} (${p.pid})`).join(", ")}` : s.failed.length ? "nothing stopped" : "nothing to stop");
    if (s.failed.length) {
      console.error(`procs.mjs stop: still alive after SIGKILL: ${s.failed.map((p) => `${p.name} (${p.pid})`).join(", ")}`);
      return 1;
    }
    return 0;
  }
  console.error("procs.mjs: unknown command (start | list | stop)");
  return 2;
}

if (isMain(import.meta.url)) process.exit(main(process.argv.slice(2)));
