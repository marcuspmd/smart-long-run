#!/usr/bin/env python3
"""Status of a smart-long-run task (.longrun/) and Stop hook for Claude Code.

Usage:
  status.py [dir]           human-readable summary
  status.py [dir] --json    JSON summary
  status.py --hook          Claude Code Stop hook mode (reads hook JSON from stdin)

In --hook mode the project dir comes from CLAUDE_PROJECT_DIR, the "cwd" field of
the hook payload, or the current directory, in that order.

Config (.ai/long-run.yml, then ~/.ai/long-run.yml): state.dir, limits.max_hook_continues,
limits.max_failures_per_criterion.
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
               "atualizado": "updated"}
STATUS_ALIASES = {"EM_ANDAMENTO": "IN_PROGRESS", "AGUARDANDO_USUARIO": "WAITING_USER",
                  "PARCIAL": "PARTIAL", "BLOQUEADO": "BLOCKED"}
SECTION_ALIASES = {"em andamento": "in progress", "próximo passo": "next step", "proximo passo": "next step"}
STOP_OK = {"DONE", "PARTIAL", "BLOCKED", "WAITING_USER"}


sys.path.insert(0, str(Path(__file__).resolve().parent))
try:
    from config_get import get as _cfg_get
except Exception:  # config helper missing: fall back to defaults
    _cfg_get = None


def read_config_value(root: Path, dotted: str):
    """Section-aware config lookup (project .ai/long-run.yml, then ~/.ai/long-run.yml)."""
    return _cfg_get(dotted, root, None) if _cfg_get else None


def find_state_dir(start: Path):
    p = start.resolve()
    for cand in [p, *p.parents]:
        name = os.environ.get("LONGRUN_DIR") or read_config_value(cand, "state.dir") or ".longrun"
        for n in dict.fromkeys([name, ".longrun"]):
            d = cand / n
            if (d / "STATE.md").is_file() or (d / "DONE.md").is_file():
                return d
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


def summarize(d: Path) -> dict:
    state = parse_state(d)
    try:
        root = next((a for a in d.parents if (a / ".ai").is_dir()), d.parent)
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


def hook_mode() -> int:
    try:
        payload = json.load(sys.stdin)
    except Exception:
        payload = {}
    base = Path(os.environ.get("CLAUDE_PROJECT_DIR") or payload.get("cwd") or os.getcwd())
    d = find_state_dir(base)
    if d is None:
        return 0  # no long run here: do not interfere
    s = summarize(d)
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

    ids = ", ".join(x["id"] for x in s["open"][:10])
    reason = (
        f"smart-long-run is not finished: status {s['status']}, phase {s['phase']}, "
        f"{open_n} open criteria ({ids}). Re-read {d.name}/STATE.md and continue from 'Next step'. "
        f"If you are truly blocked or need the user, set status to BLOCKED or WAITING_USER in "
        f"STATE.md and write the report. (forced continuation {data['count']}/{max_cont})"
    )
    print(json.dumps({"decision": "block", "reason": reason}, ensure_ascii=False))
    return 0


def main(argv) -> int:
    if "--hook" in argv:
        return hook_mode()
    args = [a for a in argv if not a.startswith("--")]
    base = Path(args[0]) if args else Path.cwd()
    d = find_state_dir(base)
    if d is None:
        print(f"no long-run state (.longrun/STATE.md) in {base.resolve()} or above")
        return 1
    s = summarize(d)
    if "--json" in argv:
        print(json.dumps(s, ensure_ascii=False, indent=2))
    else:
        print_human(s)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
