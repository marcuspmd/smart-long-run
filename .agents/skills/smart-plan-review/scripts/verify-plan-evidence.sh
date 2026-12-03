#!/usr/bin/env bash
# Verify implementation plan claims against real codebase facts.
# Checks:
#   1. Files proposed to be modified vs files that actually exist.
#   2. Proposed abstractions/classes/interfaces that might ALREADY exist in the codebase (YAGNI / phantom detection).
#   3. Proposed database tables/columns vs current schema files.
#
# Usage:
#   bash verify-plan-evidence.sh --plan <path-to-plan.md>
#   cat plan.md | bash verify-plan-evidence.sh

set -euo pipefail

ROOT="${PWD}"
PLAN_FILE=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --plan|-p) PLAN_FILE="${2:-}"; shift 2 ;;
    *) shift ;;
  esac
done

TMP_PLAN=""
if [ -n "$PLAN_FILE" ]; then
  EXP_PLAN="${PLAN_FILE/#\~/$HOME}"
  [ ! -f "$EXP_PLAN" ] && [ -f "$ROOT/$EXP_PLAN" ] && EXP_PLAN="$ROOT/$EXP_PLAN"
  if [ ! -f "$EXP_PLAN" ]; then
    echo "Error: plan file not found: $PLAN_FILE" >&2
    exit 1
  fi
  TARGET_PLAN="$EXP_PLAN"
else
  # Read from stdin if piped
  if [ ! -t 0 ]; then
    TMP_PLAN="$(mktemp)"
    cat > "$TMP_PLAN"
    TARGET_PLAN="$TMP_PLAN"
  else
    # Auto-detect newest plan
    AUTO_OUT="$(bash "$(dirname "${BASH_SOURCE[0]}")/detect-plan.sh" 2>/dev/null || true)"
    AUTO_FILE="$(echo "$AUTO_OUT" | grep '^PLAN_FILE:' | head -1 | sed 's/^PLAN_FILE:[[:space:]]*//' || true)"
    if [ -n "$AUTO_FILE" ] && [ -f "$AUTO_FILE" ]; then
      TARGET_PLAN="$AUTO_FILE"
    else
      echo "Error: no plan provided via --plan, stdin, or auto-detection." >&2
      exit 1
    fi
  fi
fi

cleanup() {
  if [ -n "$TMP_PLAN" ] && [ -f "$TMP_PLAN" ]; then
    rm -f "$TMP_PLAN"
  fi
  return 0
}
trap cleanup EXIT

echo "=== CODEBASE EVIDENCE AUDIT FOR PLAN ==="
echo "Plan: $TARGET_PLAN"
echo ""

# 1. Audit File References
echo "## 1. File Reference Audit"
CANDIDATE_PATHS=()
while IFS= read -r token; do
  clean_tok="$(echo "$token" | tr -d '`"'\''()[]:,*' | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')"
  [ -z "$clean_tok" ] && continue
  # Ignore markdown links or URLs
  [[ "$clean_tok" =~ ^https?:// ]] && continue
  CANDIDATE_PATHS+=("$clean_tok")
done < <(grep -oE '\b([a-zA-Z0-9_\-\./]+)\.(ts|js|tsx|jsx|py|go|rs|php|sql|ya?ml|json|proto|vue|svelte)\b' "$TARGET_PLAN" | sort -u || true)

EXISTING_COUNT=0
NEW_COUNT=0

if [ "${#CANDIDATE_PATHS[@]}" -eq 0 ]; then
  echo "  (No specific source code files explicitly referenced in plan)"
else
  for p in "${CANDIDATE_PATHS[@]}"; do
    if [ -f "$ROOT/$p" ]; then
      echo "  [EXISTS]      $p"
      EXISTING_COUNT=$((EXISTING_COUNT + 1))
    else
      # Check if path looks like a new file proposed in the plan
      echo "  [PROPOSED]    $p (does not currently exist)"
      NEW_COUNT=$((NEW_COUNT + 1))
    fi
  done
  echo "  Summary: $EXISTING_COUNT existing files, $NEW_COUNT proposed/new files."
fi
echo ""

# 2. Check for Potential Phantom Duplication (Entities, Classes, Interfaces, Services)
echo "## 2. Phantom Abstraction & Duplication Scan"
# Extract CamelCase and PascalCase words with suffixes like Service, Controller, Handler, Repository, Interface, Model, Adapter
IDENTIFIERS=()
while IFS= read -r ident; do
  clean_id="$(echo "$ident" | tr -d '`"'\''()[]:,*')"
  # filter out common false positives
  if [[ "$clean_id" =~ ^(Step|Phase|Task|Plan|Section|Overview|Summary|Option|Example|Table|Figure|Notice|Review)$ ]]; then
    continue
  fi
  if [ ${#clean_id} -ge 4 ]; then
    IDENTIFIERS+=("$clean_id")
  fi
done < <(grep -oE '\b[A-Z][a-zA-Z0-9]*(Service|Repository|Controller|Handler|Adapter|Port|Manager|Provider|Client|Factory|Resolver|Middleware|Schema|Model|Entity|Event|Listener|Job|Strategy|Builder|Facade|Command|Observer|State)\b' "$TARGET_PLAN" | sort -u || true)

FOUND_DUPS=0
if [ "${#IDENTIFIERS[@]}" -eq 0 ]; then
  echo "  (No major architectural symbols detected for duplication scan)"
else
  for id in "${IDENTIFIERS[@]}"; do
    # Search repository for existing occurrences of this symbol
    MATCHES=""
    if command -v rg &>/dev/null; then
      MATCHES="$(rg -w -l "$id" --glob '!*.md' --glob '!*.lock' --glob '!node_modules/**' --glob '!vendor/**' --glob '!.git/**' 2>/dev/null | head -3 || true)"
    else
      MATCHES="$(git grep -l -w "$id" -- ':(exclude)*.md' ':(exclude)*.lock' 2>/dev/null | head -3 || true)"
    fi

    if [ -n "$MATCHES" ]; then
      echo "  [ATTENTION: ALREADY EXISTS] Symbol '$id' found in:"
      while IFS= read -r mfile; do
        [ -n "$mfile" ] && echo "    -> $mfile"
      done <<< "$MATCHES"
      FOUND_DUPS=$((FOUND_DUPS + 1))
    fi
  done

  if [ "$FOUND_DUPS" -eq 0 ]; then
    echo "  Clean: None of the proposed major services/adapters match existing codebase symbols."
  else
    echo "  -> Reviewer action: Verify if the plan proposed creating these from scratch unnecessarily!"
  fi
fi
echo ""

# 3. Established Design Patterns in Repository
echo "## 3. Established Design Patterns in Repository"
PATTERNS_DETECTED=0
for pat in "Factory" "Builder" "Adapter" "Strategy" "Facade" "Command" "Observer" "State" "Repository" "Decorator"; do
  PAT_MATCHES=""
  if command -v rg &>/dev/null; then
    PAT_MATCHES="$(rg -l --type-not md --glob '!*.lock' --glob '!node_modules/**' --glob '!vendor/**' --glob '!.git/**' "[A-Z][a-zA-Z0-9]*$pat\b" 2>/dev/null | head -2 || true)"
  else
    PAT_MATCHES="$(git grep -l -E "[A-Z][a-zA-Z0-9]*$pat" -- ':(exclude)*.md' ':(exclude)*.lock' ':(exclude)*node_modules*' ':(exclude)*vendor*' 2>/dev/null | head -2 || true)"
  fi
  if [ -n "$PAT_MATCHES" ]; then
    echo "  [FOUND ACTIVE] $pat Pattern is already established in repository (e.g., $(echo "$PAT_MATCHES" | head -1))"
    PATTERNS_DETECTED=$((PATTERNS_DETECTED + 1))
  fi
done
if [ "$PATTERNS_DETECTED" -eq 0 ]; then
  echo "  (No explicit classic GoF pattern suffixes identified in root codebase)"
else
  echo "  -> Reviewer action: Check if the plan respects these established patterns instead of introducing ad-hoc mechanisms!"
fi
echo ""

# 4. Frontend Component Reusability & a11y Audit
echo "## 4. Frontend & Component Reusability Audit"
UI_DIRS=(
  "src/components" "components" "components/ui" "app/components"
  "resources/js/components" "frontend/src/components" "ui/src"
)
FOUND_UI_DIR=""
for udir in "${UI_DIRS[@]}"; do
  if [ -d "$ROOT/$udir" ]; then
    FOUND_UI_DIR="$ROOT/$udir"
    echo "  Existing UI Component directory detected: $udir"
    break
  fi
done

if [ -n "$FOUND_UI_DIR" ]; then
  # Scan plan for common UI components (Modal, Dialog, Button, Dropdown, Drawer, Select, Tabs, etc.)
  UI_SYMBOLS=()
  while IFS= read -r uisym; do
    clean_sym="$(echo "$uisym" | tr -d '`"'\''()[]:,*')"
    [ ${#clean_sym} -ge 4 ] && UI_SYMBOLS+=("$clean_sym")
  done < <(grep -oE '\b[A-Z][a-zA-Z0-9]*(Modal|Dialog|Drawer|Dropdown|Select|Button|Card|Tabs|Accordion|Sheet|Table|Badge|Toast|Popover)\b' "$TARGET_PLAN" | sort -u || true)

  if [ "${#UI_SYMBOLS[@]}" -gt 0 ]; then
    echo "  UI symbols detected in plan: ${UI_SYMBOLS[*]}"
    for sym in "${UI_SYMBOLS[@]}"; do
      EXISTING_COMP="$(find "$FOUND_UI_DIR" -type f -iname "*$(echo "$sym" | tr '[:upper:]' '[:lower:]')*" 2>/dev/null | head -2 || true)"
      if [ -n "$EXISTING_COMP" ]; then
        echo "  [POTENTIAL DUPLICATION] Plan mentions '$sym', but matching UI component exists at:"
        while IFS= read -r cfile; do
          [ -n "$cfile" ] && echo "    -> ${cfile#$ROOT/}"
        done <<< "$EXISTING_COMP"
      fi
    done
  else
    echo "  (No specific UI component primitives mentioned in plan)"
  fi
else
  echo "  No standard frontend component directory detected."
fi
echo ""

# 5. Database / Persistence Context
echo "## 5. Database / Persistence Context"
MIGRATION_DIRS=(
  "migrations" "db/migrations" "database/migrations" "prisma/migrations"
  "src/migrations" "backend/migrations" "app/migrations" "alembic"
)
FOUND_MIG=0
for mdir in "${MIGRATION_DIRS[@]}"; do
  if [ -d "$ROOT/$mdir" ]; then
    MIG_COUNT="$(find "$ROOT/$mdir" -type f 2>/dev/null | wc -l | tr -d ' ')"
    echo "  Existing migration directory: $mdir ($MIG_COUNT migration files found)"
    FOUND_MIG=1
    break
  fi
done
if [ "$FOUND_MIG" -eq 0 ]; then
  echo "  No standard migration directory detected in root."
fi

echo ""
echo "=== EVIDENCE AUDIT COMPLETE ==="
