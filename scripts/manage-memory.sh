#!/usr/bin/env bash
# Manage the smart-long-run project memory: add, edit, remove, inspect stats, or compact.
# Uses Node.js (scripts/memory.mjs); without it, falls back to append-only add and stats in bash.
#
# Usage:
#   bash manage-memory.sh --add --section "Known Pitfalls" --entry "TS 7 rejects moduleResolution Node10; use NodeNext"
#   bash manage-memory.sh --remove "old entry text" [--section "Standing Decisions"]
#   bash manage-memory.sh --replace "old entry text" --with "new entry text" [--section "Project Commands"]
#   bash manage-memory.sh --compact
#   bash manage-memory.sh --stats
#   bash manage-memory.sh --init        (create the empty memory file if missing)
#
# Default sections:
#   - Project Commands
#   - Conventions & Constraints
#   - Standing Decisions
#   - Known Pitfalls
#   - Run History

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="${PWD}"
ACTION="add"
SECTION=""
ENTRY=""
FIND_TEXT=""
REPLACE_WITH=""
MEMORY_FILE=""
CONFIG_FILE=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --add|-a)             ACTION="add"; shift ;;
    --remove|-d|--delete) ACTION="remove"; FIND_TEXT="${2:-}"; shift 2 ;;
    --replace|-r|--edit)  ACTION="replace"; FIND_TEXT="${2:-}"; shift 2 ;;
    --with|-w)            REPLACE_WITH="${2:-}"; shift 2 ;;
    --compact|-c|--prune) ACTION="compact"; shift ;;
    --stats)              ACTION="stats"; shift ;;
    --init)               ACTION="init"; shift ;;
    --section|-s)         SECTION="${2:-}"; shift 2 ;;
    --entry|-e)           ENTRY="${2:-}"; shift 2 ;;
    --file|-f)            MEMORY_FILE="${2:-}"; shift 2 ;;
    --config)             CONFIG_FILE="${2:-}"; shift 2 ;;
    *) shift ;;
  esac
done

if [ -n "$ENTRY" ] && [ "$ACTION" = "add" ]; then
  ACTION="add"
fi

# Resolve memory file path from config if not provided
if [ -z "$MEMORY_FILE" ]; then
  CANDIDATE_CONFIGS=()
  if [ -n "$CONFIG_FILE" ]; then
    CANDIDATE_CONFIGS+=("$CONFIG_FILE" "$ROOT/$CONFIG_FILE")
  fi
  FOUND_CFG="$(node "$SCRIPT_DIR/config_get.mjs" memory.file "" --root "$ROOT" 2>/dev/null || true)"
  [ -n "$FOUND_CFG" ] && MEMORY_FILE="$FOUND_CFG"
fi
[ -z "$MEMORY_FILE" ] && MEMORY_FILE=".ai/long-run-memory.md"

if [[ "$MEMORY_FILE" == /* ]]; then
  MEMORY_PATH="$MEMORY_FILE"
elif [[ "$MEMORY_FILE" == ~* ]]; then
  MEMORY_PATH="${MEMORY_FILE/#\~/$HOME}"
else
  MEMORY_PATH="$ROOT/$MEMORY_FILE"
fi

# Ensure memory file exists
if [ ! -f "$MEMORY_PATH" ]; then
  if [ "$ACTION" = "remove" ] || [ "$ACTION" = "replace" ] || [ "$ACTION" = "stats" ]; then
    echo "[manage-memory] Memory file not found at: $MEMORY_FILE"
    exit 0
  fi
  mkdir -p "$(dirname "$MEMORY_PATH")"
  cat > "$MEMORY_PATH" << 'TEMPLATE'
# Long Run Memory

## Project Commands

## Conventions & Constraints

## Standing Decisions

## Known Pitfalls

## Run History
TEMPLATE
  echo "[manage-memory] Initialized $MEMORY_FILE"
fi
[ "$ACTION" = "init" ] && exit 0

# With Node.js, edit the Markdown sections properly (scripts/memory.mjs)
if command -v node &>/dev/null; then
  node "$SCRIPT_DIR/memory.mjs" "$MEMORY_PATH" "$ACTION" "$SECTION" "$ENTRY" "$FIND_TEXT" "$REPLACE_WITH"
  exit $?
fi

# Fallback without Node.js: append-only add and a line count
echo "[manage-memory] Node.js not detected, running in bash fallback mode (add and stats only)."
if [ "$ACTION" = "add" ]; then
  [ -z "$SECTION" ] && SECTION="Known Pitfalls"
  [ -z "$ENTRY" ] && { echo "Error: --entry required" >&2; exit 1; }
  [[ "$ENTRY" != -* ]] && ENTRY="- $ENTRY"
  echo "$ENTRY" >> "$MEMORY_PATH"
  echo "[manage-memory] Appended entry to $MEMORY_FILE"
elif [ "$ACTION" = "stats" ]; then
  wc -l "$MEMORY_PATH"
fi

