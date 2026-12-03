#!/usr/bin/env bash
# Read and print the plan review config for the agent to consume.
# Merges global config (~/.ai/plan-review.yml) with project config (.ai/plan-review.yml or .ai/plan.yml).
# When both exist, prints both with labeled sections — the model applies the merge rules.
# Usage: bash load-config.sh [--global <path>] [--config <path>]
#
# Merge rules (applied by the model, not this script):
#   Scalars (language, strictness, max_findings, auto_update): project wins
#   Lists (priorities, mandatory_lenses, ignore_patterns, custom_rules, extra_skills): additive, global first + project (dedup)
#   thresholds: project values override global values
#   tools.mcps: additive; if same server in both, project entry takes precedence

ROOT="${PWD}"
GLOBAL_CONFIG=""
PROJECT_CONFIG=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --global|-g) GLOBAL_CONFIG="${2:-}"; shift 2 ;;
    --config|-c) PROJECT_CONFIG="${2:-}"; shift 2 ;;
    *) shift ;;
  esac
done

# Expand ~ in global path if provided
if [ -n "$GLOBAL_CONFIG" ]; then
  GLOBAL_CONFIG="${GLOBAL_CONFIG/#\~/$HOME}"
fi

# Expand ~ in project path if provided
if [ -n "$PROJECT_CONFIG" ]; then
  PROJECT_CONFIG="${PROJECT_CONFIG/#\~/$HOME}"
fi

# Auto-discover global config if not explicitly passed
if [ -z "$GLOBAL_CONFIG" ]; then
  for g_cfg in "$HOME/.ai/plan-review.yml" "$HOME/.ai/plan-review.yaml" "$HOME/.ai/review.yml"; do
    if [ -f "$g_cfg" ]; then
      GLOBAL_CONFIG="$g_cfg"
      break
    fi
  done
fi

# Auto-discover project config if not explicitly passed
if [ -z "$PROJECT_CONFIG" ]; then
  for p_cfg in "$ROOT/.ai/plan-review.yml" "$ROOT/.ai/plan-review.yaml" "$ROOT/.ai/plan.yml" "$ROOT/.ai/plan.yaml" "$ROOT/.ai/review.yml"; do
    if [ -f "$p_cfg" ]; then
      PROJECT_CONFIG="$p_cfg"
      break
    fi
  done
fi

FOUND=0

if [ -n "$GLOBAL_CONFIG" ] && [ -f "$GLOBAL_CONFIG" ]; then
  echo "# --- GLOBAL CONFIG: $GLOBAL_CONFIG ---"
  cat "$GLOBAL_CONFIG"
  echo ""
  FOUND=1
fi

if [ -n "$PROJECT_CONFIG" ] && [ -f "$PROJECT_CONFIG" ]; then
  echo "# --- PROJECT CONFIG: $PROJECT_CONFIG ---"
  cat "$PROJECT_CONFIG"
  echo ""
  FOUND=1
fi

if [ "$FOUND" -eq 0 ]; then
  echo "# No plan review configuration found (using default rules)."
  echo "# Checked global: ~/.ai/plan-review.yml, ~/.ai/review.yml"
  echo "# Checked project: .ai/plan-review.yml, .ai/plan.yml, .ai/review.yml"
fi

