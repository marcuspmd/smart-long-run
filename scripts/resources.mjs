#!/usr/bin/env node
/**
 * How much the machine can take right now — run before launching subagents or heavy commands in parallel.
 *
 * Usage:
 *   node resources.mjs           human-readable: CPUs, load, free memory, recommended parallelism
 *   node resources.mjs --json
 *
 * Recommendation:
 *   parallel: N   subagents that may run at once = limits.max_parallel_agents (default 2),
 *                 lowered to 1 when load(1m)/CPUs >= 0.7 or free memory < 20%
 *   heavy: ok     a heavy command (full test suite, build, docker, e2e, install) may start now
 *   heavy: wait   the machine is already busy (load >= 1.0 per CPU or free memory < 10%): finish or
 *                 stop what is running first, then re-check
 *
 * Free memory: macOS `sysctl kern.memorystatus_level` (fallback: vm_stat free+inactive+speculative),
 * Linux /proc/meminfo MemAvailable, Windows os.freemem(). Load is unknown on Windows.
 * Node.js 18+, built-in modules only.
 */
import { execFileSync } from "node:child_process";
import os from "node:os";
import { get as cfgGet } from "./config_get.mjs";
import { isMain, readText } from "./lib.mjs";

function run(cmd, args) {
  try {
    return execFileSync(cmd, args, { encoding: "utf8", timeout: 3000, stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return "";
  }
}

/** Percentage of memory that is free or reclaimable, or null if unknown. */
export function memFreePct() {
  if (process.platform === "darwin") {
    const out = run("sysctl", ["-n", "kern.memorystatus_level"]).trim();
    if (/^\d+$/.test(out)) return Number(out);
    const vm = run("vm_stat", []);
    const total = run("sysctl", ["-n", "hw.memsize"]).trim();
    const m = vm.match(/page size of (\d+)/);
    if (m && /^\d+$/.test(total)) {
      const pages = [...vm.matchAll(/Pages (?:free|inactive|speculative):\s+(\d+)/g)].reduce((s, x) => s + Number(x[1]), 0);
      return (100 * pages * Number(m[1])) / Number(total);
    }
    return null;
  }
  if (process.platform === "linux") {
    try {
      const info = Object.fromEntries([...readText("/proc/meminfo").matchAll(/^(\w+):\s+(\d+)/gm)].map((x) => [x[1], Number(x[2])]));
      if (info.MemAvailable && info.MemTotal) return (100 * info.MemAvailable) / info.MemTotal;
    } catch {
      /* fall through */
    }
  }
  const total = os.totalmem();
  return total ? (100 * os.freemem()) / total : null;
}

export function assess(maxParallel = null) {
  const cpus = os.cpus().length || 1;
  const load1 = process.platform === "win32" ? null : os.loadavg()[0];
  const mem = memFreePct();
  if (maxParallel === null) {
    const v = parseInt(cfgGet("limits.max_parallel_agents", process.cwd(), null) || 2, 10);
    maxParallel = Number.isNaN(v) ? 2 : v;
  }
  maxParallel = Math.max(1, maxParallel);
  const perCpu = load1 !== null ? load1 / cpus : 0;
  const reasons = [];
  if (perCpu >= 0.7) reasons.push(`load ${load1.toFixed(1)} on ${cpus} CPUs`);
  if (mem !== null && mem < 20) reasons.push(`free memory ${mem.toFixed(0)}%`);
  const parallel = reasons.length ? 1 : maxParallel;
  const heavy = perCpu >= 1.0 || (mem !== null && mem < 10) ? "wait" : "ok";
  return { cpus, load1, load_per_cpu: Math.round(perCpu * 100) / 100, mem_free_pct: mem,
    max_parallel_agents: maxParallel, parallel, heavy, reasons };
}

if (isMain(import.meta.url)) {
  const r = assess();
  if (process.argv.includes("--json")) {
    console.log(JSON.stringify(r, null, 2));
  } else {
    const load = r.load1 !== null ? r.load1.toFixed(1) : "?";
    const mem = r.mem_free_pct !== null ? `${r.mem_free_pct.toFixed(0)}%` : "?";
    console.log(`machine: ${r.cpus} CPUs · load(1m) ${load} (${Math.round(r.load_per_cpu * 100)}% per CPU) · free memory ${mem}`);
    const why = r.reasons.length ? ` (lowered from ${r.max_parallel_agents}: ${r.reasons.join(", ")})` : "";
    console.log(`parallel: ${r.parallel}${why}`);
    console.log(`heavy: ${r.heavy}` + (r.heavy === "ok" ? "" : " — finish or stop what is running, then re-check"));
  }
}
