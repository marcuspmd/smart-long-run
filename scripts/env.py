#!/usr/bin/env python3
"""Environment adapter for smart-long-run: which agent is running the skill, and what to
use there for /goal, /grill-me, subagents, structured questions, models and continuity.

Usage:
  python3 env.py            human summary (read it in phase 0)
  python3 env.py --json     machine-readable
  python3 env.py --get goal print one capability (goal | grill_me | subagents | questions | continuity)

Environment = $LONGRUN_ENV, else config `environment` (auto | claude-code | antigravity |
gemini-cli | other), else — under auto — detected from the process environment:
  claude-code  CLAUDECODE=1, CLAUDE_CODE_SESSION_ID or CLAUDE_PROJECT_DIR set
  gemini-cli   GEMINI_CLI=1
  other        none of the above
Antigravity has no reliable marker variable (an installed CLI exports ANTIGRAVITY_* even
when another agent is running), so it is never guessed: init asks and writes
`environment: antigravity`. Undetected, the skill's own protocols still work.

/goal and /grill-me: config `adapters.goal` / `adapters.grill_me` (auto | native | skill).
auto → native only in Antigravity (where both commands exist); everywhere else the skill's
own protocols are used — references/goal.md and references/grill-me.md — optionally exposed
as slash commands by scripts/install-commands.sh.
"""
import argparse
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import config_get  # noqa: E402

ENVIRONMENTS = ("claude-code", "antigravity", "gemini-cli", "other")
MARK = "smart-long-run"
CLASSES = ("explore", "mechanical", "implement", "complex", "verifier")

# Default model per task class, per environment (written by init.sh --env)
DEFAULT_MODELS = {
    "claude-code": {"explore": "haiku", "mechanical": "haiku", "implement": "sonnet",
                    "complex": "opus", "verifier": "opus"},
    "antigravity": {"explore": "flash-lite", "mechanical": "flash-lite", "implement": "flash",
                    "complex": "pro", "verifier": "pro"},
    "gemini-cli": {"explore": "flash-lite", "mechanical": "flash-lite", "implement": "flash",
                   "complex": "pro", "verifier": "pro"},
    "other": {c: "inherit" for c in CLASSES},
}
CLAUDE_ALIASES = {"haiku", "sonnet", "opus", "fable", "inherit"}
GEMINI_ALIASES = {"flash-lite", "flash", "pro", "inherit"}


def detect(environ=None) -> tuple:
    """(environment, reason) from the process environment."""
    e = os.environ if environ is None else environ
    if e.get("CLAUDECODE") == "1" or e.get("CLAUDE_CODE_SESSION_ID") or e.get("CLAUDE_PROJECT_DIR"):
        return "claude-code", "CLAUDECODE / CLAUDE_CODE_* set"
    if e.get("GEMINI_CLI") == "1":
        return "gemini-cli", "GEMINI_CLI=1"
    return "other", "no known agent variable"


def resolve_environment(root: Path, environ=None) -> tuple:
    e = os.environ if environ is None else environ
    forced = (e.get("LONGRUN_ENV") or "").strip().lower()
    if forced in ENVIRONMENTS:
        return forced, "LONGRUN_ENV"
    v = str(config_get.get("environment", root, "auto") or "auto").strip().lower()
    if v in ENVIRONMENTS:
        return v, "config: environment"
    return detect(environ)


def _installed_command(root: Path, env: str, name: str) -> str:
    home = Path.home()
    if env == "claude-code":
        cands = [root / ".claude/commands" / f"{name}.md", home / ".claude/commands" / f"{name}.md"]
    elif env == "gemini-cli":
        cands = [root / ".gemini/commands" / f"{name}.toml", home / ".gemini/commands" / f"{name}.toml"]
    else:
        return ""
    for c in cands:
        try:
            if c.is_file() and MARK in c.read_text(encoding="utf-8"):
                return str(c)
        except OSError:
            pass
    return ""


def _stop_hook_installed(root: Path) -> bool:
    for f in (root / ".claude/settings.local.json", root / ".claude/settings.json",
              Path.home() / ".claude/settings.json"):
        try:
            if f.is_file() and MARK in f.read_text(encoding="utf-8"):
                return True
        except OSError:
            pass
    return False


def _adapter(root: Path, env: str, key: str, name: str) -> dict:
    mode = str(config_get.get(f"adapters.{key}", root, "auto") or "auto").strip().lower()
    native = mode == "native" or (mode == "auto" and env == "antigravity")
    if native:
        return {"use": "native", "how": f"use the environment's own /{name} command",
                "protocol": f"references/{name}.md (fallback if /{name} is unavailable)"}
    cmd = _installed_command(root, env, name)
    how = f"follow references/{name}.md (smart-long-run's own /{name})"
    if cmd:
        how += f" — also available as /{name} ({cmd})"
    elif env in ("claude-code", "gemini-cli"):
        how += f" — `bash scripts/install-commands.sh` exposes it as /{name}"
    return {"use": "skill", "how": how, "protocol": f"references/{name}.md", "command_file": cmd}


def models(root: Path, env: str) -> dict:
    out = {}
    for c in CLASSES:
        v = str(config_get.get(f"models.{c}", root, DEFAULT_MODELS[env][c]) or DEFAULT_MODELS[env][c])
        if env == "antigravity":
            passed = "inherit" if v == "inherit" else v.replace("-", "_")
        elif env == "claude-code":
            passed = "(omit model)" if v == "inherit" else v
        else:
            passed = v
        out[c] = {"config": v, "pass": passed}
    return out


def model_warnings(env: str, mdl: dict) -> list:
    vals = {m["config"] for m in mdl.values()}
    if env == "claude-code" and vals & (GEMINI_ALIASES - {"inherit"}):
        return ["models.* are Gemini aliases but the environment is Claude Code: subagent spawns would "
                "fail. Use haiku/sonnet/opus (`bash scripts/init.sh --force --env claude-code`) or edit models.*"]
    if env in ("antigravity", "gemini-cli") and vals & (CLAUDE_ALIASES - {"inherit"}):
        return [f"models.* contain Claude aliases but the environment is {env}: use flash-lite/flash/pro"]
    return []


def describe(root: Path = None, environ=None) -> dict:
    root = Path(root or Path.cwd()).resolve()
    env, why = resolve_environment(root, environ)
    mdl = models(root, env)
    info = {
        "environment": env,
        "detected_by": why,
        "goal": _adapter(root, env, "goal", "goal"),
        "grill_me": _adapter(root, env, "grill_me", "grill-me"),
        "models": mdl,
        "warnings": model_warnings(env, mdl),
    }
    if env == "claude-code":
        info["subagents"] = "Agent tool — pass `model` from models.* (haiku | sonnet | opus | fable); inherit = omit it"
        info["questions"] = "AskUserQuestion (≤ 4 per call, recommended option first)"
        hook = _stop_hook_installed(root)
        info["continuity"] = ("Stop hook installed — keeps the run going while IN_PROGRESS" if hook else
                              "Stop hook NOT installed — offer `bash scripts/install-hook.sh` for multi-hour runs")
    elif env == "antigravity":
        info["subagents"] = 'invoke_subagent(TypeName="self"|"research", Role=..., Model=flash_lite|flash|pro|inherit, Prompt=...)'
        info["questions"] = "ask_question (≤ 4 per call, recommended option first)"
        info["continuity"] = "native /goal keeps the session on the task; state files survive /compact"
    elif env == "gemini-cli":
        info["subagents"] = "the CLI's subagent/delegation tool when present (model from models.*), else work in the main session"
        info["questions"] = "a structured question tool when present, else numbered options in the chat (recommended first)"
        info["continuity"] = "state files in .longrun/ + the goal protocol (references/goal.md); resume with 'continua de onde parou'"
    else:
        info["subagents"] = "the environment's delegation tool if any; none → adversarial self-check (references/verifier.md)"
        info["questions"] = "numbered options in the chat (recommended first)"
        info["continuity"] = "state files in .longrun/ + the goal protocol (references/goal.md)"
    return info


def human(info: dict) -> str:
    lines = [f"environment: {info['environment']}  ({info['detected_by']})",
             f"/goal:       {info['goal']['use']} — {info['goal']['how']}",
             f"/grill-me:   {info['grill_me']['use']} — {info['grill_me']['how']}",
             f"subagents:   {info['subagents']}",
             f"questions:   {info['questions']}",
             f"continuity:  {info['continuity']}",
             "models:      " + " · ".join(f"{c} → {m['pass']}" for c, m in info["models"].items())]
    lines += [f"WARNING: {w}" for w in info["warnings"]]
    return "\n".join(lines)


def main():
    ap = argparse.ArgumentParser(description="smart-long-run environment adapter")
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--get", choices=["environment", "goal", "grill_me", "subagents", "questions", "continuity"])
    ap.add_argument("--root", default=None)
    a = ap.parse_args()
    info = describe(a.root)
    if a.get:
        v = info[a.get]
        print(v["use"] if isinstance(v, dict) else v)
    elif a.json:
        print(json.dumps(info, ensure_ascii=False, indent=2))
    else:
        print(human(info))
    return 0


if __name__ == "__main__":
    sys.exit(main())
