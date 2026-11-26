#!/usr/bin/env python3
"""Render assets/templates/long-run.yml into a config file (called by init.sh).

Usage: render_config.py <out> --language L --mode M --env E [--detected-env E]
                        [--test CMD] [--lint CMD] [--typecheck CMD] [--build CMD]
                        [--hooks review|none] [--budget-time 3h] [--budget-tokens 5M]
                        [--unversioned] [--no-auto-memory] [--criterion TEXT ...]
"""
import argparse
import sys
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent
sys.path.insert(0, str(SCRIPTS))
import env as E  # noqa: E402

TPL = SCRIPTS.parent / "assets/templates/long-run.yml"


def q(v: str) -> str:
    return v.replace("\\", "\\\\").replace('"', '\\"')


def render(a) -> str:
    model_env = a.detected_env if a.env == "auto" else a.env
    models = E.DEFAULT_MODELS.get(model_env, E.DEFAULT_MODELS["other"])
    review = a.hooks == "review"
    subs = {
        "{{LANGUAGE}}": q(a.language), "{{MODE}}": a.mode, "{{ENVIRONMENT}}": a.env,
        "{{CMD_TEST}}": q(a.test), "{{CMD_LINT}}": q(a.lint),
        "{{CMD_TYPECHECK}}": q(a.typecheck), "{{CMD_BUILD}}": q(a.build),
        "{{MAX_DURATION}}": q(a.budget_time),
        "{{MAX_TOKENS}}": f'"{q(a.budget_tokens)}"' if a.budget_tokens else "0",
        "{{VERSIONED}}": "false" if a.unversioned else "true",
        "{{AUTO_MEMORY}}": "false" if a.no_auto_memory else "true",
        "{{HOOK_PLAN_REVIEW}}": "smart-plan-review" if review else "",
        "{{HOOK_CODE_REVIEW}}": "smart-code-review" if review else "",
    }
    for c in E.CLASSES:
        subs["{{MODEL_" + c.upper() + "}}"] = models[c]
    s = TPL.read_text(encoding="utf-8")
    for k, v in subs.items():
        s = s.replace(k, v)
    crits = [c.strip() for c in a.criterion if c.strip()]
    if crits:
        s = s.replace("always_criteria: []",
                      "always_criteria:\n" + "\n".join(f'  - "{q(c)}"' for c in crits), 1)
    return s


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("out")
    ap.add_argument("--language", default="pt-BR")
    ap.add_argument("--mode", default="auto", choices=["auto", "lean", "full"])
    ap.add_argument("--env", default="auto", choices=["auto", *E.ENVIRONMENTS])
    ap.add_argument("--detected-env", default="other", choices=list(E.ENVIRONMENTS))
    ap.add_argument("--hooks", default="none", choices=["review", "none"])
    for k in ("test", "lint", "typecheck", "build", "budget-time", "budget-tokens"):
        ap.add_argument(f"--{k}", default="")
    ap.add_argument("--unversioned", action="store_true")
    ap.add_argument("--no-auto-memory", action="store_true")
    ap.add_argument("--criterion", action="append", default=[])
    a = ap.parse_args()
    out = Path(a.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(render(a), encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
