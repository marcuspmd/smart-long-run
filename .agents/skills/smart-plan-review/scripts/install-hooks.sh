#!/usr/bin/env bash
# Install Git hooks for automated plan reviews and pre-commit validations.
#
# Usage:
#   bash install-hooks.sh [--pre-commit] [--pre-push]

set -euo pipefail

ROOT="${PWD}"
GIT_DIR="$ROOT/.git"

if [ ! -d "$GIT_DIR" ]; then
  echo "Error: Not a git repository ($GIT_DIR not found)." >&2
  exit 1
fi

HOOKS_DIR="$GIT_DIR/hooks"
mkdir -p "$HOOKS_DIR"

PRE_COMMIT_HOOK="$HOOKS_DIR/pre-commit"

echo "Installing smart-plan-review git hooks in $HOOKS_DIR..."

# Check if pre-commit already exists
if [ -f "$PRE_COMMIT_HOOK" ]; then
  if grep -q "smart-plan-review" "$PRE_COMMIT_HOOK"; then
    echo "smart-plan-review hook already installed in $PRE_COMMIT_HOOK"
    exit 0
  fi
  echo "Appending plan check to existing pre-commit hook..."
  cat >> "$PRE_COMMIT_HOOK" << 'HOOK_EOF'

# --- smart-plan-review hook ---
# Verify if any unreviewed plan files are being committed
UNREVIEWED_PLANS=$(git diff --cached --name-only | grep -E '^(\.claude/plans|plans|docs/plans)/.*\.md$' | grep -v '\-review\.md$' || true)
if [ -n "$UNREVIEWED_PLANS" ]; then
  echo "[smart-plan-review] Warning: Plan file(s) staged for commit without accompanying review:"
  for p in $UNREVIEWED_PLANS; do
    echo "  - $p"
  done
  echo "Run 'review this plan' or 'bash scripts/detect-plan.sh' to verify before merging."
fi
# --- end smart-plan-review hook ---
HOOK_EOF
else
  cat > "$PRE_COMMIT_HOOK" << 'HOOK_EOF'
#!/usr/bin/env bash
set -e

# --- smart-plan-review hook ---
UNREVIEWED_PLANS=$(git diff --cached --name-only | grep -E '^(\.claude/plans|plans|docs/plans)/.*\.md$' | grep -v '\-review\.md$' || true)
if [ -n "$UNREVIEWED_PLANS" ]; then
  echo "[smart-plan-review] Warning: Plan file(s) staged for commit without accompanying review:"
  for p in $UNREVIEWED_PLANS; do
    echo "  - $p"
  done
  echo "Tip: Run 'review this plan' or 'bash scripts/detect-plan.sh' before implementation."
fi
# --- end smart-plan-review hook ---
HOOK_EOF
fi

chmod +x "$PRE_COMMIT_HOOK"
echo " Pre-commit hook installed successfully at $PRE_COMMIT_HOOK"

