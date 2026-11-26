#!/usr/bin/env python3
"""Lifecycle hooks runner for smart-long-run.

Supports running custom validation commands, telemetry logging, and triggering
external skills (such as running smart-plan-review after grill-me).

Configured under `hooks:` in `.ai/long-run.yml`:
  hooks:
    post_grill_me: "smart-plan-review"   # skill to run after /grill-me / contract
    post_contract: ""
    post_plan: "smart-plan-review"
    pre_execution: ""
    post_execution: ""
    post_verification: "smart-code-review"
    on_change_of_approach: ""
    on_decision: ""

A value with a space, path separator or shell metacharacter (or ending in .sh/.py/.js)
is run as a shell command from the project root; anything else is a skill name the agent
must invoke. Every trigger is recorded in telemetry.jsonl (decisions are always recorded
by telemetry.py — there is no separate "telemetry" hook).

Usage:
  python3 hook.py run <hook_name> [state_dir] [--reason "..."] [--evidence "..."]
  python3 hook.py get <hook_name>
  python3 hook.py list
"""
import argparse
import json
import os
import shlex
import subprocess
import sys
from pathlib import Path

# Add scripts directory to path for config and status imports
SCRIPTS_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(SCRIPTS_DIR))

import config_get
from status import find_state_dir
from telemetry import record_event

KNOWN_HOOKS = [
    "post_grill_me",
    "post_contract",
    "post_plan",
    "pre_execution",
    "post_execution",
    "post_verification",
    "on_change_of_approach",
    "on_decision",
]


def get_hook_config(hook_name: str, root: Path = None) -> str:
    """Reads hooks.<hook_name> from .ai/long-run.yml."""
    val = config_get.get(f"hooks.{hook_name}", root=root, default="")
    return str(val).strip() if val else ""


def list_hooks(root: Path = None) -> dict:
    """Lists all configured hooks."""
    result = {}
    for h in KNOWN_HOOKS:
        val = get_hook_config(h, root=root)
        if val:
            result[h] = val
    return result


def is_command(target: str) -> bool:
    """Check if target is a shell command/script rather than a skill name."""
    if not target:
        return False
    target = target.strip()
    if any(ch in target for ch in (" ", "/", "\\", ">", "<", "|", "&", ";", "$", "(", ")", "`", "=")):
        return True
    if target.endswith(".sh") or target.endswith(".py") or target.endswith(".js"):
        return True
    return False


def run_hook(hook_name: str, state_dir: Path, reason: str = "", evidence: str = "",
             env_extra: dict = None) -> dict:
    state_dir = Path(state_dir).resolve()
    root = config_get.project_root(state_dir)
    hook_val = get_hook_config(hook_name, root=root)

    if not hook_val:
        return {"status": "noop", "hook": hook_name, "message": f"No hook configured for '{hook_name}'."}

    # Prepare environment for hooks
    env = dict(os.environ)
    env["LONGRUN_DIR"] = str(state_dir)
    env["LONGRUN_SLUG"] = state_dir.name
    env["HOOK_NAME"] = hook_name
    if env_extra:
        env.update(env_extra)

    # 1. Executable command / script
    if is_command(hook_val):
        try:
            res = subprocess.run(
                hook_val,
                shell=True,
                cwd=str(root),
                capture_output=True,
                text=True,
                env=env,
                timeout=120
            )
            status_str = "success" if res.returncode == 0 else "failed"
            record_event(
                state_dir=state_dir,
                event=f"hook_{hook_name}",
                decision=f"Executed hook '{hook_name}' ({status_str})",
                rationale=reason or f"Triggered command: {hook_val}",
                evidence=evidence or (res.stdout.strip() or res.stderr.strip()),
                metadata={"hook": hook_name, "command": hook_val, "exit_code": res.returncode}
            )
            return {
                "status": "executed",
                "hook": hook_name,
                "command": hook_val,
                "exit_code": res.returncode,
                "stdout": res.stdout,
                "stderr": res.stderr
            }
        except Exception as e:
            record_event(
                state_dir=state_dir,
                event=f"hook_{hook_name}",
                decision=f"Hook '{hook_name}' failed to execute",
                rationale=str(e),
                evidence=evidence,
                metadata={"hook": hook_name, "error": str(e)}
            )
            return {"status": "error", "hook": hook_name, "error": str(e)}

    # 2. Skill invocation required (e.g. smart-plan-review, smart-code-review)
    record_event(
        state_dir=state_dir,
        event=f"hook_{hook_name}",
        decision=f"Delegating to skill '{hook_val}' via hook '{hook_name}'",
        rationale=reason or f"Post-hook '{hook_name}' requires running skill '{hook_val}'",
        evidence=evidence,
        metadata={"hook": hook_name, "skill": hook_val}
    )
    return {
        "status": "invoke_skill",
        "hook": hook_name,
        "skill": hook_val,
        "message": f"Run skill '{hook_val}' to validate {hook_name} before proceeding."
    }


def main():
    parser = argparse.ArgumentParser(description="smart-long-run lifecycle hooks")
    subparsers = parser.add_subparsers(dest="action")

    # run
    p_run = subparsers.add_parser("run", help="Run a lifecycle hook")
    p_run.add_argument("hook_name", help="Hook name (e.g. post_grill_me, post_plan, post_verification)")
    p_run.add_argument("state_dir", nargs="?", default=".", help="State directory")
    p_run.add_argument("--reason", "-r", default="", help="Reason / rationale for this hook trigger")
    p_run.add_argument("--evidence", "-e", default="", help="Supporting evidence")
    p_run.add_argument("--json", action="store_true", help="Output JSON")

    # get
    p_get = subparsers.add_parser("get", help="Get configured value of a hook")
    p_get.add_argument("hook_name", help="Hook name")

    # list
    p_list = subparsers.add_parser("list", help="List all configured hooks")
    p_list.add_argument("--json", action="store_true", help="Output JSON")

    args = parser.parse_args()

    if args.action == "get":
        val = get_hook_config(args.hook_name)
        if val:
            print(val)
            return 0
        return 1

    if args.action == "list":
        hooks = list_hooks()
        if args.json:
            print(json.dumps(hooks, indent=2))
        else:
            if not hooks:
                print("No lifecycle hooks configured in .ai/long-run.yml.")
            else:
                for k, v in hooks.items():
                    print(f"  {k}: {v}")
        return 0

    if args.action == "run":
        resolved = find_state_dir(Path(args.state_dir)) or Path(args.state_dir).resolve()
        result = run_hook(args.hook_name, resolved, reason=args.reason, evidence=args.evidence)
        if args.json:
            print(json.dumps(result, ensure_ascii=False, indent=2))
        else:
            if result["status"] == "noop":
                print(f"[hook] {result['message']}")
            elif result["status"] == "invoke_skill":
                print(f"[hook] {result['message']}")
            elif result["status"] == "executed":
                print(f"[hook] Executed '{result['command']}' (exit {result['exit_code']})")
                if result["stdout"].strip():
                    print(result["stdout"].strip())
            elif result["status"] == "error":
                print(f"[hook ERROR] {result['error']}", file=sys.stderr)
                return 1
        return 0

    parser.print_help()
    return 1


if __name__ == "__main__":
    sys.exit(main())
