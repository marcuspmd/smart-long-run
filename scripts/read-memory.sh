#!/usr/bin/env bash
# Print the smart-long-run project memory: commands, conventions, standing decisions,
# known pitfalls and run history that should carry over from one long run to the next.
#
# Usage: bash read-memory.sh [--file <path>]
#
# Lookup order: --file · memory.file in .ai/long-run.yml · .ai/long-run-memory.md · .claude/long-run-memory.md

ROOT="${PWD}"
CUSTOM_FILE=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --file|-f) CUSTOM_FILE="${2:-}"; shift 2 ;;
    *) shift ;;
  esac
done

if [ -z "$CUSTOM_FILE" ]; then
  SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  CUSTOM_FILE="$(python3 "$SCRIPT_DIR/config_get.py" memory.file "" --root "$ROOT" 2>/dev/null || true)"
fi

CANDIDATES=()
if [ -n "$CUSTOM_FILE" ]; then
  CUSTOM_FILE="${CUSTOM_FILE/#\~/$HOME}"
  [[ "$CUSTOM_FILE" != /* ]] && CUSTOM_FILE="$ROOT/$CUSTOM_FILE"
  CANDIDATES+=("$CUSTOM_FILE")
fi
CANDIDATES+=("$ROOT/.ai/long-run-memory.md" "$ROOT/.claude/long-run-memory.md")

for f in "${CANDIDATES[@]}"; do
  if [ -f "$f" ]; then
    echo "# --- LONG RUN MEMORY: $f ---"
    cat "$f"
    exit 0
  fi
done

echo "# No long-run memory yet (.ai/long-run-memory.md does not exist)."
echo "# It is created on the first write: bash scripts/write-memory.sh -s \"Project Commands\" -e \"...\""
exit 0
