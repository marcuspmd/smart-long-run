#!/usr/bin/env bash
# Read and print the project's plan review memory.
# Memory stores recurring architectural patterns, accepted scope decisions, ADR references,
# and known false positives across plan reviews.
#
# Usage: bash read-memory.sh [--file <path>]
#
# Default lookup order:
#   1. .ai/plan-memory.md
#   2. .ai/review-memory.md (shared with smart-code-review)
#   3. .claude/plan-memory.md

ROOT="${PWD}"
CUSTOM_FILE=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --file|-f) CUSTOM_FILE="${2:-}"; shift 2 ;;
    *) shift ;;
  esac
done

if [ -n "$CUSTOM_FILE" ]; then
  TARGET="${CUSTOM_FILE/#\~/$HOME}"
  if [ -f "$TARGET" ]; then
    echo "# --- PLAN MEMORY: $TARGET ---"
    cat "$TARGET"
    exit 0
  else
    echo "Warning: specified memory file not found: $TARGET" >&2
    exit 1
  fi
fi

CANDIDATES=(
  "$ROOT/.ai/plan-memory.md"
  "$ROOT/.ai/review-memory.md"
  "$ROOT/.claude/plan-memory.md"
)

for f in "${CANDIDATES[@]}"; do
  if [ -f "$f" ]; then
    echo "# --- PLAN MEMORY: $f ---"
    cat "$f"
    exit 0
  fi
done

echo "# No plan review memory found (.ai/plan-memory.md does not exist yet)."
echo "# Memory will be initialized on first write or can be created manually."
exit 0

