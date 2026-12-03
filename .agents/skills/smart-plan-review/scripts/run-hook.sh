#!/usr/bin/env bash
# Execute a configured lifecycle hook for plan review.
#
# Supported hooks:
#   pre_review    - Runs before plan analysis starts
#   post_review   - Runs after report generation
#   on_rejected   - Runs only when plan receives REJECTED verdict
#   on_approved   - Runs when plan is APPROVED or APPROVED WITH RESERVATIONS
#
# Usage:
#   bash run-hook.sh <hook_name> [--verdict <APPROVED|REJECTED>] [--plan <path>] [--report <path>]

set -euo pipefail

ROOT="${PWD}"
HOOK_NAME="${1:-}"

if [ -z "$HOOK_NAME" ]; then
  echo "Usage: bash run-hook.sh <pre_review|post_review|on_rejected|on_approved> [options]" >&2
  exit 1
fi
shift

VERDICT=""
PLAN_PATH=""
REPORT_PATH=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --verdict|-v) VERDICT="${2:-}"; shift 2 ;;
    --plan|-p)    PLAN_PATH="${2:-}"; shift 2 ;;
    --report|-r)  REPORT_PATH="${2:-}"; shift 2 ;;
    *) shift ;;
  esac
done

# Discover config file
CONFIG_FILE=""
for cfg in "$ROOT/.ai/plan-review.yml" "$ROOT/.ai/plan-review.yaml" "$ROOT/.ai/plan.yml" "$HOME/.ai/plan-review.yml"; do
  if [ -f "$cfg" ]; then
    CONFIG_FILE="$cfg"
    break
  fi
done

if [ -z "$CONFIG_FILE" ]; then
  # No config, hook is a no-op
  exit 0
fi

# Extract hook command using python or awk
HOOK_CMD=""
if command -v python3 &>/dev/null; then
  HOOK_CMD="$(python3 - "$CONFIG_FILE" "$HOOK_NAME" << 'PYEOF'
import sys, re

cfg_path = sys.argv[1]
hook_key = sys.argv[2]

try:
    with open(cfg_path, 'r', encoding='utf-8') as f:
        content = f.read()

    # Search in hooks: section
    m = re.search(r'^\s*' + re.escape(hook_key) + r':\s*["\']?([^"\'\n\r]+)["\']?', content, re.MULTILINE)
    if m:
        val = m.group(1).strip()
        if val:
            print(val)
except Exception:
    pass
PYEOF
  )"
fi

if [ -z "$HOOK_CMD" ]; then
  # No hook configured for this event
  exit 0
fi

echo "[hook] Executing '$HOOK_NAME': $HOOK_CMD"

# Export environment variables for hook script
export PLAN_REVIEW_HOOK="$HOOK_NAME"
export PLAN_REVIEW_VERDICT="$VERDICT"
export PLAN_FILE="$PLAN_PATH"
export PLAN_REPORT_FILE="$REPORT_PATH"

# Run command
eval "$HOOK_CMD"

