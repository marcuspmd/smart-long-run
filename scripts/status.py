#!/usr/bin/env python3
"""Status of a smart-long-run task (.longrun/) and Stop hook for Claude Code.

Usage:
  status.py [dir]           human-readable summary
  status.py [dir] --json    JSON summary
  status.py --hook          Claude Code Stop hook mode (reads hook JSON from stdin)

In --hook mode the project dir comes from CLAUDE_PROJECT_DIR, the "cwd" field of
the hook payload, or the current directory, in that order.

Config (.ai/long-run.yml, then ~/.ai/long-run.yml): state.dir, limits.max_hook_continues,
limits.max_failures_per_criterion, and the budget keys read by usage.py.
The hook also enforces the run's time/token budget (usage.py): over budget, it blocks once
more to make Claude pause the run cleanly (status PAUSED + report), then lets it stop.
Env overrides: LONGRUN_DIR, LONGRUN_MAX_CONTINUES.
Standard library only; Python 3.8+. Accepts the older Portuguese keys as well.
"""
import json
import os
import re
import sys
from pathlib import Path

CRIT_RE = re.compile(r"^\s*-\s*\[(?P<mark>[ xX!?])\]\s*(?P<id>D\d+)\b(?P<rest>.*)$")
FIELD_RE = re.compile(r"\s\|\s*(?:verify|verificar|attempts|tentativas)\s*:", re.I)
ATTEMPTS_RE = re.compile(r"\|\s*(?:attempts|tentativas)\s*:\s*(\d+)\s*$", re.I)
KV_RE = re.compile(r"^\s*([a-z_]+)\s*:\s*([^#\n]*?)\s*(?:#.*)?$", re.I)

# Portuguese aliases (state files written by earlier versions)
KEY_ALIASES = {"fase": "phase", "rodada_verificacao": "verification_round", "max_rodadas": "max_rounds",
               "atualizado": "updated", "motivo_parada": "stop_reason"}
STATUS_ALIASES = {"EM_ANDAMENTO": "IN_PROGRESS", "AGUARDANDO_USUARIO": "WAITING_USER",
                  "PARCIAL": "PARTIAL", "BLOQUEADO": "BLOCKED", "PAUSADO": "PAUSED"}
SECTION_ALIASES = {"em andamento": "in progress", "próximo passo": "next step", "proximo passo": "next step"}
STOP_OK = {"DONE", "PARTIAL", "BLOCKED", "PAUSED", "WAITING_USER"}
BUDGET_BLOCKS = 2  # forced continuations used to pause an over-budget run before letting it stop


sys.path.insert(0, str(Path(__file__).resolve().parent))
try:
    from config_get import get as _cfg_get, project_root as _project_root
except Exception:  # config helper missing: fall back to defaults
    _cfg_get = None

    def _project_root(d):
        return Path(d).resolve().parent
try:
    import usage as _usage
except Exception:  # usage accounting is optional: never break status / the hook
    _usage = None


def read_config_value(root: Path, dotted: str):
    """Section-aware config lookup (project .ai/long-run.yml, then ~/.ai/long-run.yml)."""
    return _cfg_get(dotted, root, None) if _cfg_get else None


def find_all_state_dirs(start: Path) -> list:
    """Finds all smart-long-run state directories (e.g. inside .longrun/<slug>)."""
    p = start.resolve()
    if (p / "STATE.md").is_file():
        return [p]
    dirs = []
    for cand in [p, *p.parents]:
        name = os.environ.get("LONGRUN_DIR") or read_config_value(cand, "state.dir") or ".longrun"
        base_dir = cand / name
        if base_dir.is_dir():
            if (base_dir / "STATE.md").is_file():
                dirs.append(base_dir)
            for sub in sorted(base_dir.iterdir()):
                if sub.is_dir() and sub.name != "archive" and (sub / "STATE.md").is_file():
                    dirs.append(sub)
        if dirs:
            return dirs
    return dirs


def find_state_dir(start: Path):
    # 1. If start itself is a state dir:
    p = start.resolve()
    if (p / "STATE.md").is_file() or (p / "DONE.md").is_file():
        return p

    # 2. Check parents and state.dir / LONGRUN_DIR:
    for cand in [p, *p.parents]:
        name = os.environ.get("LONGRUN_DIR") or read_config_value(cand, "state.dir") or ".longrun"
        for n in dict.fromkeys([name, ".longrun"]):
            base_dir = cand / n
            # If start was a slug relative to base_dir
            if start.name and (base_dir / start.name / "STATE.md").is_file():
                return base_dir / start.name
            # If flat state dir
            if (base_dir / "STATE.md").is_file() or (base_dir / "DONE.md").is_file():
                return base_dir
            # Check current pointer
            cur_file = base_dir / "current"
            if cur_file.is_file():
                try:
                    slug = cur_file.read_text(encoding="utf-8").strip()
                    if slug and (base_dir / slug / "STATE.md").is_file():
                        return base_dir / slug
                except Exception:
                    pass
            # Find subdirectories with STATE.md
            if base_dir.is_dir():
                subruns = [s for s in base_dir.iterdir() if s.is_dir() and s.name != "archive" and (s / "STATE.md").is_file()]
                if subruns:
                    # Prefer active/in_progress run, or most recently modified
                    def sort_key(d):
                        try:
                            st = (d / "STATE.md").read_text(encoding="utf-8")
                            is_active = 1 if "status: IN_PROGRESS" in st or "status: EM_ANDAMENTO" in st else 0
                            return (is_active, (d / "STATE.md").stat().st_mtime)
                        except Exception:
                            return (0, 0)
                    subruns.sort(key=sort_key, reverse=True)
                    return subruns[0]
    return None


def parse_state(d: Path) -> dict:
    state, sections, section = {}, {}, None
    f = d / "STATE.md"
    if not f.exists():
        return state
    for line in f.read_text(encoding="utf-8").splitlines():
        if line.startswith("## "):
            section = line[3:].strip().lower()
            section = SECTION_ALIASES.get(section, section)
            sections[section] = []
            continue
        if section:
            if line.strip():
                sections[section].append(line.strip())
            continue
        m = KV_RE.match(line)
        if m:
            k = m.group(1).lower()
            state[KEY_ALIASES.get(k, k)] = m.group(2).strip()
    state["_sections"] = sections
    return state


def parse_done(d: Path) -> list:
    f = d / "DONE.md"
    crits = []
    if not f.exists():
        return crits
    text = re.sub(r"<!--.*?-->", "", f.read_text(encoding="utf-8"), flags=re.S)  # ignore commented examples
    for line in text.splitlines():
        m = CRIT_RE.match(line)
        if not m:
            continue
        rest = m.group("rest").rstrip()
        a = ATTEMPTS_RE.search(rest)
        fm = FIELD_RE.search(rest)  # criterion text ends at " | verify:" — a "|" inside the text is fine
        crits.append({
            "id": m.group("id"),
            "status": {" ": "pending", "x": "passed", "!": "failed", "?": "disputed"}[m.group("mark").lower()],
            "attempts": int(a.group(1)) if a else 0,
            "provisional": bool(re.search(r"\((provisional|provisório|provisorio)\)", rest, re.I)),
            "text": (rest[:fm.start()] if fm else rest).strip(" —-"),
        })
    return crits


def plan_done(d: Path) -> int:
    f = d / "PLAN.md"
    if not f.exists():
        return 0
    return len(re.findall(r"^\s*-\s*\[[xX]\]", f.read_text(encoding="utf-8"), re.M))


def measure_usage(d: Path, checkpoint=False, sid=None, transcript_path=None):
    if not _usage:
        return None
    try:
        return _usage.checkpoint(d, sid, transcript_path) if checkpoint else _usage.measure(d)
    except Exception:
        return None


def summarize(d: Path, usage=None) -> dict:
    state = parse_state(d)
    try:
        root = _project_root(d)
        stuck_at = int(read_config_value(root, "limits.max_failures_per_criterion") or 3)
    except ValueError:
        stuck_at = 3
    crits = parse_done(d)
    counts = {k: 0 for k in ("pending", "passed", "failed", "disputed")}
    for c in crits:
        counts[c["status"]] += 1
    status = state.get("status", "?").upper()
    sec = state.get("_sections", {})
    return {
        "dir": str(d),
        "run": state.get("run", ""),
        "phase": state.get("phase", "?"),
        "status": STATUS_ALIASES.get(status, status),
        "verification_round": state.get("verification_round", "?"),
        "max_rounds": state.get("max_rounds", "?"),
        "gate": state.get("gate", "?"),
        "criteria": counts,
        "total": len(crits),
        "open": [c for c in crits if c["status"] in ("pending", "failed")],
        "mode": state.get("mode", "?"),
        "stuck": [c for c in crits if c["attempts"] >= stuck_at and c["status"] != "passed"],
        "stuck_at": stuck_at,
        "provisional": [c["id"] for c in crits if c["provisional"]],
        "plan_tasks_done": plan_done(d),
        "in_progress": " ".join(sec.get("in progress", [])),
        "next_step": " ".join(sec.get("next step", [])),
        "stop_reason": state.get("stop_reason", ""),
        "usage": usage,
    }


def print_human(s: dict):
    c = s["criteria"]
    print(f"smart-long-run: {s['dir']}" + (f"  (run: {s['run']})" if s["run"] else ""))
    print(f"  phase: {s['phase']}  |  status: {s['status']}  |  mode: {s['mode']}  |  gate: {s['gate']}  |  "
          f"round {s['verification_round']}/{s['max_rounds']}")
    print(f"  criteria: {c['passed']}/{s['total']} passed, {c['failed']} failed, "
          f"{c['pending']} pending, {c['disputed']} disputed")
    for x in s["open"]:
        print(f"    - {x['id']} [{x['status']}, {x['attempts']} att.] {x['text'][:90]}")
    if s["stuck"]:
        print(f"  ⚠ {s['stuck_at']}+ failed attempts (change approach): " + ", ".join(x["id"] for x in s["stuck"]))
    if s["provisional"]:
        print("  provisional (no gate): " + ", ".join(s["provisional"]))
    if s["in_progress"]:
        print(f"  in progress: {s['in_progress'][:200]}")
    if s["next_step"]:
        print(f"  next step: {s['next_step'][:200]}")
    if s["status"] == "PAUSED" and s["stop_reason"] not in ("", "none"):
        print(f"  paused: {s['stop_reason']} — resume with a new budget (see SKILL.md, phase 0)")
    u = s.get("usage")
    if u and _usage:
        print(f"  usage: {_usage.status_line(u)}")


def hook_mode() -> int:
    try:
        payload = json.load(sys.stdin)
    except Exception:
        payload = {}
    base = Path(os.environ.get("CLAUDE_PROJECT_DIR") or payload.get("cwd") or os.getcwd())
    d = find_state_dir(base)
    if d is None:
        return 0  # no long run here: do not interfere
    u = measure_usage(d, checkpoint=True, sid=payload.get("session_id"), transcript_path=payload.get("transcript_path"))
    s = summarize(d, u)
    counter = d / ".hook_count"
    if s["status"] in STOP_OK or s["total"] == 0:
        try:
            counter.unlink()
        except FileNotFoundError:
            pass
        return 0
    open_n = s["criteria"]["pending"] + s["criteria"]["failed"]
    if open_n == 0:
        return 0  # everything verified; only the report/status is left — let it stop

    max_cont = int(os.environ.get("LONGRUN_MAX_CONTINUES") or read_config_value(base, "limits.max_hook_continues") or 30)
    sig = f"{s['status']}|{s['phase']}|{s['criteria']['passed']}|{s['plan_tasks_done']}"
    data = {"sig": sig, "count": 0}
    if counter.exists():
        try:
            data = json.loads(counter.read_text())
        except Exception:
            pass
    if data.get("sig") != sig:  # progress since last block → reset
        data = {"sig": sig, "count": 0}
    data["count"] = int(data.get("count", 0)) + 1
    counter.write_text(json.dumps(data))
    if data["count"] > max_cont:
        return 0  # no progress for too many forced continuations: stop forcing

    budget = (u or {}).get("budget", {}).get("status")
    if budget == "EXCEEDED":
        data["budget_blocks"] = int(data.get("budget_blocks", 0)) + 1
        counter.write_text(json.dumps(data))
        if data["budget_blocks"] > BUDGET_BLOCKS:
            return 0  # already told to pause: let it stop
        reason = (
            f"smart-long-run budget exceeded ({_usage.budget_line(u)}). Do not start new work. Pause the run now: "
            f"in {d.name}/STATE.md set status: PAUSED and stop_reason: {u['budget']['reason']}, write a precise "
            f"'Next step'; write REPORT.md with status PAUSED, what is done/open and the block from "
            f"`python3 {Path(__file__).resolve().parent}/usage.py --markdown`; then stop."
        )
        print(json.dumps({"decision": "block", "reason": reason}, ensure_ascii=False))
        return 0

    ids = ", ".join(x["id"] for x in s["open"][:10])
    reason = (
        f"smart-long-run is not finished: status {s['status']}, phase {s['phase']}, "
        f"{open_n} open criteria ({ids}). Re-read {d.name}/STATE.md and continue from 'Next step'. "
        f"If you are truly blocked or need the user, set status to BLOCKED or WAITING_USER in "
        f"STATE.md and write the report. (forced continuation {data['count']}/{max_cont})"
    )
    if budget == "WARN":
        reason += f" Budget almost used ({_usage.budget_line(u)}): {_usage.advice('WARN')}"
    print(json.dumps({"decision": "block", "reason": reason}, ensure_ascii=False))
    return 0


def main(argv) -> int:
    if "--hook" in argv:
        return hook_mode()
    args = [a for a in argv if not a.startswith("--")]
    base = Path(args[0]) if args else Path.cwd()

    if "--all" in argv:
        all_dirs = find_all_state_dirs(base)
        if not all_dirs:
            print(f"no long-run runs found in {base.resolve()}")
            return 1
        summaries = [summarize(d, measure_usage(d)) for d in all_dirs]
        if "--json" in argv:
            print(json.dumps(summaries, ensure_ascii=False, indent=2))
        else:
            print(f"smart-long-run: {len(summaries)} run(s) found\n")
            for s in summaries:
                print_human(s)
                print("-" * 50)
        return 0

    d = find_state_dir(base)
    if d is None:
        print(f"no long-run state (.longrun/STATE.md) in {base.resolve()} or above")
        return 1
    s = summarize(d, measure_usage(d))
    if "--json" in argv:
        print(json.dumps(s, ensure_ascii=False, indent=2))
    else:
        print_human(s)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
