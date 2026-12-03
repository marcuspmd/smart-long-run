#!/usr/bin/env bash
# Discover installed peer skills and print their paths for the agent to read.
# The agent reads each discovered SKILL.md for domain/architectural constraints — it does NOT invoke them.
# Usage: bash discover-skills.sh [--extra-paths <path1,path2,...>]
#
# Compatible with POSIX / Bash 3.2+ (macOS default) and Bash 4+.

ROOT="${PWD}"
EXTRA_PATHS=""

# Names to exclude — self and any known aliases/mirrors
SELF_NAMES=("smart-plan-review" "plan-review")

while [[ $# -gt 0 ]]; do
  case "$1" in
    --extra-paths|-e) EXTRA_PATHS="${2:-}"; shift 2 ;;
    *) shift ;;
  esac
done

FOUND=0
SEEN_DIRS=":"

is_self() {
  local name="$1"
  for self in "${SELF_NAMES[@]}"; do
    [ "$name" = "$self" ] && return 0
  done
  return 1
}

is_seen() {
  local dir="$1"
  [[ "$SEEN_DIRS" == *":$dir:"* ]]
}

mark_seen() {
  local dir="$1"
  SEEN_DIRS="${SEEN_DIRS}${dir}:"
}

scan_dir() {
  local parent="$1"
  local scope_label="$2"
  [ ! -d "$parent" ] && return

  for skill_dir in "$parent"/*; do
    [ ! -d "$skill_dir" ] && continue
    local skill_name
    skill_name="$(basename "$skill_dir")"

    is_self "$skill_name" && continue

    local canonical
    canonical="$(cd "$skill_dir" 2>/dev/null && pwd -P || echo "$skill_dir")"
    is_seen "$canonical" && continue
    mark_seen "$canonical"

    local skill_file="$skill_dir/SKILL.md"
    if [ -f "$skill_file" ]; then
      local desc=""
      desc="$(grep -m 1 -E '^description:' "$skill_file" 2>/dev/null | sed 's/^description:[[:space:]]*//' | tr -d '"\047' || true)"
      echo "SKILL:$skill_name|$scope_label|$skill_file|$desc"
      FOUND=$((FOUND + 1))
    fi
  done
}

# 1. Project-level skills
scan_dir "$ROOT/.agents/skills" "project"
scan_dir "$ROOT/.agent/skills"  "project"
scan_dir "$ROOT/.skills"        "project"

# 2. Global skills
scan_dir "$HOME/.claude/skills"              "global"
scan_dir "$HOME/.gemini/config/skills"       "global"
scan_dir "$HOME/.config/skills"              "global"
scan_dir "$HOME/.cursor/skills"              "global"

# 3. Extra paths from config / CLI
if [ -n "$EXTRA_PATHS" ]; then
  IFS=',' read -ra PATH_ARRAY <<< "$EXTRA_PATHS"
  for raw_p in "${PATH_ARRAY[@]}"; do
    raw_p="$(echo "$raw_p" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')"
    [ -z "$raw_p" ] && continue
    expanded="${raw_p/#\~/$HOME}"
    if [ -f "$expanded/SKILL.md" ]; then
      sname="$(basename "$expanded")"
      is_self "$sname" && continue
      echo "SKILL:$sname|custom|$expanded/SKILL.md|"
      FOUND=$((FOUND + 1))
    elif [ -d "$expanded" ]; then
      scan_dir "$expanded" "custom"
    fi
  done
fi

if [ "$FOUND" -eq 0 ]; then
  echo "# No peer skills discovered."
fi

