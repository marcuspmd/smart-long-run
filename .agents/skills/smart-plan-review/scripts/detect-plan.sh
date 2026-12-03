#!/usr/bin/env bash
# Detect, locate, and inspect implementation plans for review.
# Automatically locates plans from plan mode, documentation, or custom paths.
#
# Usage:
#   bash detect-plan.sh                     # Auto-detect most recent plan
#   bash detect-plan.sh --plan <path>       # Inspect a specific plan file
#   bash detect-plan.sh --list              # List all discovered plans
#   bash detect-plan.sh --search <term>     # Search plans by name or content
#   bash detect-plan.sh --dir <dir>         # Look for plans in a custom directory

set -euo pipefail

ROOT="${PWD}"
PLAN_FILE=""
ACTION="auto"
SEARCH_TERM=""
CUSTOM_DIR=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --plan|-p)   PLAN_FILE="${2:-}"; shift 2 ;;
    --last|-l)   ACTION="last"; shift ;;
    --list)      ACTION="list"; shift ;;
    --search|-s) ACTION="search"; SEARCH_TERM="${2:-}"; shift 2 ;;
    --dir|-d)    CUSTOM_DIR="${2:-}"; shift 2 ;;
    *) shift ;;
  esac
done

# If a specific plan file is given
if [ -n "$PLAN_FILE" ]; then
  EXPANDED="${PLAN_FILE/#\~/$HOME}"
  if [ ! -f "$EXPANDED" ] && [ -f "$ROOT/$EXPANDED" ]; then
    EXPANDED="$ROOT/$EXPANDED"
  fi
  if [ ! -f "$EXPANDED" ]; then
    echo "Error: specified plan file does not exist: $PLAN_FILE" >&2
    exit 1
  fi
  TARGET_PLAN="$EXPANDED"
else
  # Discover candidate plan locations
  CANDIDATE_DIRS=(
    "$ROOT/.claude/plans"
    "$ROOT/plans"
    "$ROOT/docs/plans"
    "$ROOT/docs/specs"
    "$ROOT/specs"
    "$ROOT/.ai/plans"
    "$HOME/.claude/plans"
  )

  if [ -n "$CUSTOM_DIR" ]; then
    EXP_DIR="${CUSTOM_DIR/#\~/$HOME}"
    [ -d "$EXP_DIR" ] && CANDIDATE_DIRS=("$EXP_DIR" "${CANDIDATE_DIRS[@]}")
  fi

  # Gather all candidate .md files
  FOUND_PLANS=()
  for cdir in "${CANDIDATE_DIRS[@]}"; do
    if [ -d "$cdir" ]; then
      while IFS= read -r f; do
        [ -f "$f" ] && FOUND_PLANS+=("$f")
      done < <(find "$cdir" -maxdepth 2 -type f -name "*.md" 2>/dev/null || true)
    fi
  done

  # Also search root directory for plan-related markdown files
  while IFS= read -r f; do
    [ -f "$f" ] && FOUND_PLANS+=("$f")
  done < <(find "$ROOT" -maxdepth 1 -type f \( -iname "*plan*.md" -o -iname "*rfc*.md" -o -iname "*spec*.md" \) 2>/dev/null || true)

  # Deduplicate discovered plans
  UNIQUE_PLANS=()
  SEEN=":"
  for p in "${FOUND_PLANS[@]}"; do
    if [[ "$SEEN" != *":$p:"* ]]; then
      SEEN="${SEEN}${p}:"
      UNIQUE_PLANS+=("$p")
    fi
  done

  if [ "$ACTION" = "list" ]; then
    echo "=== Discovered Plans (${#UNIQUE_PLANS[@]}) ==="
    if [ "${#UNIQUE_PLANS[@]}" -eq 0 ]; then
      echo "No plans discovered in standard directories."
      exit 0
    fi
    for p in "${UNIQUE_PLANS[@]}"; do
      MOD_TIME=""
      if stat -f "%Sm" "$p" &>/dev/null; then
        MOD_TIME="$(stat -f "%Sm" -t "%Y-%m-%d %H:%M" "$p")"
      elif stat -c "%y" "$p" &>/dev/null; then
        MOD_TIME="$(stat -c "%y" "$p" | cut -d'.' -f1)"
      fi
      echo "  [$MOD_TIME] $p"
    done
    exit 0
  fi

  if [ "$ACTION" = "search" ]; then
    echo "=== Searching plans for: '$SEARCH_TERM' ==="
    MATCH_COUNT=0
    for p in "${UNIQUE_PLANS[@]}"; do
      if [[ "$(basename "$p")" =~ $SEARCH_TERM ]] || grep -qi "$SEARCH_TERM" "$p" 2>/dev/null; then
        echo "  Match: $p"
        MATCH_COUNT=$((MATCH_COUNT + 1))
      fi
    done
    if [ "$MATCH_COUNT" -eq 0 ]; then
      echo "No matching plans found."
    fi
    exit 0
  fi

  # Auto / last mode: pick the most recently modified file
  if [ "${#UNIQUE_PLANS[@]}" -eq 0 ]; then
    echo "# No plan file detected in standard directories."
    echo "# Provide plan content directly or specify a path via: --plan <path>"
    exit 0
  fi

  # Find newest file among UNIQUE_PLANS
  NEWEST="${UNIQUE_PLANS[0]}"
  for p in "${UNIQUE_PLANS[@]}"; do
    if [ "$p" -nt "$NEWEST" ]; then
      NEWEST="$p"
    fi
  done
  TARGET_PLAN="$NEWEST"
fi

# Print Plan Metadata & Inspection
LINE_COUNT="$(wc -l < "$TARGET_PLAN" | tr -d ' ')"
WORD_COUNT="$(wc -w < "$TARGET_PLAN" | tr -d ' ')"
TITLE="$(grep -m 1 -E '^# ' "$TARGET_PLAN" | sed 's/^# //' || basename "$TARGET_PLAN" .md)"

echo "PLAN_FILE: $TARGET_PLAN"
echo "PLAN_TITLE: $TITLE"
echo "PLAN_STATS: $LINE_COUNT lines, $WORD_COUNT words"
echo ""
echo "=== Plan Sections ==="
grep -E '^##+ ' "$TARGET_PLAN" | sed 's/^/  /' || echo "  (No markdown headers detected)"
echo ""

echo "=== Repository Files Referenced in Plan ==="
# Extract probable file paths referenced in plan and check if they exist in repo
FOUND_REFS=0
while IFS= read -r token; do
  clean_token="$(echo "$token" | tr -d '`"'\''()[]:,')"
  if [ -f "$ROOT/$clean_token" ]; then
    echo "  [EXISTS] $clean_token"
    FOUND_REFS=$((FOUND_REFS + 1))
  fi
done < <(grep -oE '\b([a-zA-Z0-9_\-\./]+)\.(ts|js|tsx|jsx|py|go|rs|php|sql|ya?ml|json|md|sh|proto)\b' "$TARGET_PLAN" | sort -u || true)

if [ "$FOUND_REFS" -eq 0 ]; then
  echo "  (No direct existing file references confirmed)"
fi

