#!/usr/bin/env bash
# Interactive and automated initialization of plan review configuration and memory.
# Creates .ai/plan-review.yml, .ai/plan-memory.md, and optional .ai/plan-rules.md.
#
# Usage:
#   bash init.sh                # Interactive mode (asks questions with smart defaults)
#   bash init.sh --defaults     # Non-interactive mode with standard defaults
#   bash init.sh --global       # Create global config in ~/.ai/plan-review.yml
#   bash init.sh --with-hooks   # Also initialize git / workflow hooks

set -euo pipefail

ROOT="${PWD}"
INTERACTIVE=1
IS_GLOBAL=0
WITH_HOOKS=0
FORCE=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --defaults|-d|--non-interactive|-y) INTERACTIVE=0; shift ;;
    --global|-g) IS_GLOBAL=1; shift ;;
    --with-hooks) WITH_HOOKS=1; shift ;;
    --force|-f) FORCE=1; shift ;;
    *) shift ;;
  esac
done

if [ "$IS_GLOBAL" -eq 1 ]; then
  TARGET_DIR="$HOME/.ai"
  CONFIG_FILE="$TARGET_DIR/plan-review.yml"
  MEMORY_FILE=""
  RULES_FILE=""
else
  TARGET_DIR="$ROOT/.ai"
  CONFIG_FILE="$TARGET_DIR/plan-review.yml"
  MEMORY_FILE="$TARGET_DIR/plan-memory.md"
  RULES_FILE="$TARGET_DIR/plan-rules.md"
fi

echo "=================================================="
echo "    smart-plan-review: Project Initialization     "
echo "=================================================="
echo "Target directory: $TARGET_DIR"
echo ""

# Auto-detect project context
DETECTED_STACK=""
[ -f "$ROOT/composer.json" ] && DETECTED_STACK="PHP / Laravel"
[ -f "$ROOT/package.json" ]  && DETECTED_STACK="Node / TypeScript"
[ -f "$ROOT/Cargo.toml" ]    && DETECTED_STACK="Rust"
[ -f "$ROOT/go.mod" ]        && DETECTED_STACK="Go"
[ -f "$ROOT/pyproject.toml" ] || [ -f "$ROOT/requirements.txt" ] && DETECTED_STACK="Python"

if [ -n "$DETECTED_STACK" ]; then
  echo "Detected project stack: $DETECTED_STACK"
else
  echo "Project stack: Generic / Multi-language"
fi
echo ""

# Default values
LANG_CHOICE="pt-BR"
STRICTNESS_CHOICE="standard"
MAX_FINDINGS="6"
R3_APPROVAL="true"

# Interactive wizard if terminal attached and interactive mode enabled
if [ "$INTERACTIVE" -eq 1 ] && [ -t 0 ]; then
  # 1. Language
  echo "1. Report Language:"
  echo "   [1] pt-BR (Portuguese - Brazil) [default]"
  echo "   [2] en (English)"
  echo "   [3] es (Spanish)"
  read -r -p "Select language (1-3) [1]: " lang_input || true
  case "${lang_input:-1}" in
    2) LANG_CHOICE="en" ;;
    3) LANG_CHOICE="es" ;;
    *) LANG_CHOICE="pt-BR" ;;
  esac

  # 2. Strictness
  echo ""
  echo "2. Review Strictness:"
  echo "   [1] standard (Blocker on unrequested R2/R3, warning on minor scope inflation) [default]"
  echo "   [2] strict   (Blocker on ANY unrequested artifact - zero tolerance for YAGNI)"
  echo "   [3] lenient  (Flags R3 as blockers; treats R2 as reservations)"
  read -r -p "Select strictness (1-3) [1]: " strict_input || true
  case "${strict_input:-1}" in
    2) STRICTNESS_CHOICE="strict" ;;
    3) STRICTNESS_CHOICE="lenient" ;;
    *) STRICTNESS_CHOICE="standard" ;;
  esac

  # 3. R3 Database / Contract Gate
  echo ""
  read -r -p "Require human confirmation for any plan introducing database schema / migrations (R3)? (y/n) [y]: " r3_input || true
  case "${r3_input:-y}" in
    [nN]*) R3_APPROVAL="false" ;;
    *) R3_APPROVAL="true" ;;
  esac

  # 4. Hooks
  if [ "$IS_GLOBAL" -eq 0 ]; then
    echo ""
    read -r -p "Install Git pre-commit hook to verify plans or run checks? (y/n) [n]: " hook_input || true
    case "${hook_input:-n}" in
      [yY]*) WITH_HOOKS=1 ;;
      *) WITH_HOOKS=0 ;;
    esac
  fi
  echo ""
fi

mkdir -p "$TARGET_DIR"

# Write Config File
if [ -f "$CONFIG_FILE" ] && [ "$FORCE" -eq 0 ]; then
  echo "Configuration file already exists: $CONFIG_FILE (skipping, use --force to overwrite)"
else
  cat > "$CONFIG_FILE" << EOF
# .ai/plan-review.yml
# Configuration for smart-plan-review

language: "$LANG_CHOICE"
strictness: "$STRICTNESS_CHOICE"
max_findings: $MAX_FINDINGS

thresholds:
  max_unrequested_artifacts: 0
  r3_requires_human_approval: $R3_APPROVAL
  max_complexity_budget: 12

mandatory_lenses:
  - product
  - architect
  - yagni
  - data_ops
  - qa

priorities:
  - "Eliminate phantom abstractions and premature generalization"
  - "Verify all claims against real codebase files and schema"
  - "Ensure zero-downtime compatibility for all database changes"
  - "Require observable criteria for test-first development"

memory:
  file: ".ai/plan-memory.md"
  auto_update: false

rules_file: ".ai/plan-rules.md"

# Workflow Lifecycle Hooks (optional)
hooks:
  pre_review: ""
  post_review: ""
  on_rejected: ""
  on_approved: ""
EOF
  echo "Created configuration: $CONFIG_FILE"
fi

# Write Memory File (if project-level)
if [ -n "$MEMORY_FILE" ]; then
  if [ -f "$MEMORY_FILE" ] && [ "$FORCE" -eq 0 ]; then
    echo "Memory file already exists: $MEMORY_FILE (preserving)"
  else
    cat > "$MEMORY_FILE" << 'EOF'
# Plan Review Memory

## Architectural Decisions

## Accepted Scope Patterns

## Known Existing Components

## Project Conventions & Constraints

## False Positives & Exceptions
EOF
    echo "Created memory file: $MEMORY_FILE"
  fi
fi

# Write Rules File (if project-level)
if [ -n "$RULES_FILE" ]; then
  if [ -f "$RULES_FILE" ] && [ "$FORCE" -eq 0 ]; then
    echo "Rules file already exists: $RULES_FILE (preserving)"
  else
    cat > "$RULES_FILE" << 'EOF'
# Project Architectural Rules for Plans

# Add team-specific constraints here. The System Architect and Minimalist lenses
# enforce these rules as BLOCKER criteria.

1. **Rule of Two for Abstractions**: Never create an interface or port for a single consumer. Require two active consumers before generalizing.
2. **Database Migrations**: Every new table or column must include a rollback strategy. Never add NOT NULL without a default or backfill plan.
3. **Domain Purity**: Core business logic must remain independent of external transport and presentation frameworks.
EOF
    echo "Created rules template: $RULES_FILE"
  fi
fi

# Install hooks if requested
if [ "$WITH_HOOKS" -eq 1 ] && [ -f "$(dirname "${BASH_SOURCE[0]}")/install-hooks.sh" ]; then
  bash "$(dirname "${BASH_SOURCE[0]}")/install-hooks.sh"
fi

echo ""
echo " smart-plan-review setup complete!"
echo "   Config: $CONFIG_FILE"
[ -n "$MEMORY_FILE" ] && echo "   Memory: $MEMORY_FILE"
[ -n "$RULES_FILE" ]  && echo "   Rules:  $RULES_FILE"
echo ""
echo "Try running: bash scripts/detect-plan.sh or trigger with 'review this plan'"

