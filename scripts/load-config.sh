#!/usr/bin/env bash
# Print the smart-long-run configuration for the agent to consume.
# Shows global (~/.ai/long-run.yml) and project (.ai/long-run.yml) config with labeled sections;
# the model applies the merge rules below.
#
# Usage: bash load-config.sh [--global <path>] [--config <path>]
#
# Merge rules (applied by the model, not this script):
#   Scalars (language, mode, auto_update, versioned, ...): project wins
#   limits / verification / commands / state / git / memory: per-key, project wins
#   Lists (always_criteria): additive, global first + project (dedup)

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

GLOBAL_CONFIG="${GLOBAL_CONFIG/#\~/$HOME}"
PROJECT_CONFIG="${PROJECT_CONFIG/#\~/$HOME}"

if [ -z "$GLOBAL_CONFIG" ]; then
  for f in "$HOME/.ai/long-run.yml" "$HOME/.ai/long-run.yaml"; do
    [ -f "$f" ] && { GLOBAL_CONFIG="$f"; break; }
  done
fi
if [ -z "$PROJECT_CONFIG" ]; then
  for f in "$ROOT/.ai/long-run.yml" "$ROOT/.ai/long-run.yaml"; do
    [ -f "$f" ] && { PROJECT_CONFIG="$f"; break; }
  done
fi

FOUND=0
if [ -n "$GLOBAL_CONFIG" ] && [ -f "$GLOBAL_CONFIG" ]; then
  echo "# --- GLOBAL CONFIG: $GLOBAL_CONFIG ---"; cat "$GLOBAL_CONFIG"; echo ""; FOUND=1
fi
if [ -n "$PROJECT_CONFIG" ] && [ -f "$PROJECT_CONFIG" ]; then
  echo "# --- PROJECT CONFIG: $PROJECT_CONFIG ---"; cat "$PROJECT_CONFIG"; echo ""; FOUND=1
fi
if [ "$FOUND" -eq 0 ]; then
  echo "# No smart-long-run configuration found (using defaults)."
  echo "# Defaults: mode auto · 5 verification rounds · 3 failures per criterion before changing approach ·"
  echo "#           independent verifier on · state in .longrun/ (versioned, archived) · memory .ai/long-run-memory.md (auto_update)."
  echo "# Create one with: bash scripts/init.sh   (or say \"/smart-long-run init\")"
fi
