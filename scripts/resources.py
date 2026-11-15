#!/usr/bin/env python3
"""How much the machine can take right now — run before launching subagents or heavy commands in parallel.

Usage:
  resources.py           human-readable: CPUs, load, free memory, recommended parallelism
  resources.py --json

Recommendation:
  parallel: N   subagents that may run at once = limits.max_parallel_agents (default 2),
                lowered to 1 when load(1m)/CPUs >= 0.7 or free memory < 20%
  heavy: ok     a heavy command (full test suite, build, docker, e2e, install) may start now
  heavy: wait   the machine is already busy (load >= 1.0 per CPU or free memory < 10%): finish or
                stop what is running first, then re-check

Free memory: macOS `sysctl kern.memorystatus_level` (fallback: vm_stat free+inactive+speculative),
Linux /proc/meminfo MemAvailable. Standard library only; Python 3.8+.
"""
import json
import os
import re
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
try:
    from config_get import get as _cfg_get
except Exception:
    _cfg_get = None


def _run(cmd):
    try:
        return subprocess.run(cmd, capture_output=True, text=True, timeout=3).stdout
    except Exception:
        return ""


def mem_free_pct():
    """Percentage of memory that is free or reclaimable, or None if unknown."""
    if sys.platform == "darwin":
        out = _run(["sysctl", "-n", "kern.memorystatus_level"]).strip()
        if out.isdigit():
            return float(out)
        vm, total = _run(["vm_stat"]), _run(["sysctl", "-n", "hw.memsize"]).strip()
        m = re.search(r"page size of (\d+)", vm)
        if m and total.isdigit():
            page = int(m.group(1))
            pages = sum(int(x) for x in re.findall(r"Pages (?:free|inactive|speculative):\s+(\d+)", vm))
            return 100.0 * pages * page / int(total)
        return None
    try:
        info = dict(re.findall(r"^(\w+):\s+(\d+)", Path("/proc/meminfo").read_text(), re.M))
        return 100.0 * int(info["MemAvailable"]) / int(info["MemTotal"])
    except Exception:
        return None


def assess(max_parallel=None) -> dict:
    cpus = os.cpu_count() or 1
    try:
        load1 = os.getloadavg()[0]
    except (OSError, AttributeError):
        load1 = None
    mem = mem_free_pct()
    if max_parallel is None:
        try:
            max_parallel = int((_cfg_get("limits.max_parallel_agents", Path.cwd(), None) if _cfg_get else None) or 2)
        except ValueError:
            max_parallel = 2
    max_parallel = max(1, max_parallel)
    per_cpu = (load1 / cpus) if load1 is not None else 0.0
    reasons = []
    parallel = max_parallel
    if per_cpu >= 0.7:
        reasons.append(f"load {load1:.1f} on {cpus} CPUs")
    if mem is not None and mem < 20:
        reasons.append(f"free memory {mem:.0f}%")
    if reasons:
        parallel = 1
    heavy = "wait" if per_cpu >= 1.0 or (mem is not None and mem < 10) else "ok"
    return {"cpus": cpus, "load1": load1, "load_per_cpu": round(per_cpu, 2), "mem_free_pct": mem,
            "max_parallel_agents": max_parallel, "parallel": parallel, "heavy": heavy, "reasons": reasons}


def main(argv) -> int:
    r = assess()
    if "--json" in argv:
        print(json.dumps(r, indent=2))
        return 0
    load = f"{r['load1']:.1f}" if r["load1"] is not None else "?"
    mem = f"{r['mem_free_pct']:.0f}%" if r["mem_free_pct"] is not None else "?"
    print(f"machine: {r['cpus']} CPUs · load(1m) {load} ({r['load_per_cpu']:.0%} per CPU) · free memory {mem}")
    why = f" (lowered from {r['max_parallel_agents']}: {', '.join(r['reasons'])})" if r["reasons"] else ""
    print(f"parallel: {r['parallel']}{why}")
    print(f"heavy: {r['heavy']}" + ("" if r["heavy"] == "ok" else " — finish or stop what is running, then re-check"))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
