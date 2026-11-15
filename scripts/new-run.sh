#!/usr/bin/env bash
# Create the state folder for a new long run from the templates.
# If a finished run (DONE/PARTIAL/BLOCKED) is already there, it is archived first.
# An unfinished run is never overwritten unless --force (then it is archived as "interrupted").
#
# Usage:
#   bash new-run.sh <slug> [--force] [--dir .longrun] [--lean]
#     --lean   skip PLAN.md (small, clear tasks)
#
# Reads state.dir, state.archive, limits.max_verification_rounds, limits.max_duration and
# limits.max_tokens from .ai/long-run.yml (project) or ~/.ai/long-run.yml (global) when present.
# The budget written to STATE.md is the config default; the gate may change it.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TPL_DIR="$SCRIPT_DIR/../assets/templates"
ROOT="${PWD}"
SLUG=""
FORCE=0
LEAN=0
STATE_DIR=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --force|-f) FORCE=1; shift ;;
    --lean)     LEAN=1; shift ;;
    --dir|-d)   STATE_DIR="${2:-}"; shift 2 ;;
    -*)         echo "unknown option: $1" >&2; exit 1 ;;
    *)          SLUG="$1"; shift ;;
  esac
done

[ -z "$SLUG" ] && { echo "usage: new-run.sh <slug> [--force] [--lean] [--dir <path>]" >&2; exit 1; }
SLUG="$(echo "$SLUG" | tr '[:upper:]' '[:lower:]' | sed -E 's/[^a-z0-9]+/-/g; s/^-+|-+$//g' | cut -c1-48)"

cfg() { python3 "$SCRIPT_DIR/config_get.py" "$1" "$2" --root "$ROOT"; }  # section-aware lookup

[ -z "$STATE_DIR" ] && STATE_DIR="$(cfg state.dir .longrun)"
ARCHIVE="$(cfg state.archive true)"
MAX_ROUNDS="$(cfg limits.max_verification_rounds 5)"
BUDGET_TIME="$(cfg limits.max_duration none)"; [ -z "$BUDGET_TIME" ] || [ "$BUDGET_TIME" = "0" ] && BUDGET_TIME="none"
BUDGET_TOKENS="$(cfg limits.max_tokens none)"; [ -z "$BUDGET_TOKENS" ] || [ "$BUDGET_TOKENS" = "0" ] && BUDGET_TOKENS="none"
MODE_NAME="$( [ "$LEAN" -eq 1 ] && echo lean || echo full )"
DEST="$ROOT/$STATE_DIR"
NOW="$(date '+%Y-%m-%d %H:%M')"
STAMP="$(date '+%Y%m%d-%H%M')"

if [ -f "$DEST/STATE.md" ]; then
  STATUS=$(grep -E '^\s*status\s*:' "$DEST/STATE.md" | head -1 | sed -E 's/^[^:]*:[[:space:]]*//; s/[[:space:]]*#.*$//' | tr '[:lower:]' '[:upper:]')
  OLD=$(grep -E '^\s*run\s*:' "$DEST/STATE.md" | head -1 | sed -E 's/^[^:]*:[[:space:]]*//; s/[[:space:]]*#.*$//')
  [ -z "$OLD" ] && OLD="run"
  case "$STATUS" in
    DONE|PARTIAL|BLOCKED|PARCIAL|BLOQUEADO) TAG="" ;;
    *)
      if [ "$FORCE" -ne 1 ]; then
        echo "[new-run] An unfinished run is in $STATE_DIR/ (status: ${STATUS:-?})." >&2
        echo "[new-run] Resume it, or pass --force to archive it as interrupted." >&2
        exit 2
      fi
      TAG="-interrupted" ;;
  esac
  if [ "$ARCHIVE" = "false" ] && [ "$FORCE" -ne 1 ]; then
    echo "[new-run] state.archive is false and a previous run exists; remove it or pass --force." >&2
    exit 2
  fi
  TARGET="$DEST/archive/${STAMP}-${OLD}${TAG}"
  mkdir -p "$TARGET"
  find "$DEST" -mindepth 1 -maxdepth 1 ! -name archive -exec mv {} "$TARGET"/ \;
  rm -f "$TARGET/.hook_count"
  echo "[new-run] Archived previous run to $STATE_DIR/archive/$(basename "$TARGET")"
  echo "[new-run] (Run History in memory has no path; archives are found by slug under $STATE_DIR/archive/)"
fi

mkdir -p "$DEST"
for f in REQUEST SPEC DONE STATE LOG PLAN; do
  [ "$f" = "PLAN" ] && [ "$LEAN" -eq 1 ] && continue
  sed -e "s/{{SLUG}}/$SLUG/g" -e "s/{{DATE}}/$NOW/g" -e "s/{{MAX_ROUNDS}}/$MAX_ROUNDS/g" -e "s/{{MODE}}/$MODE_NAME/g" \
    -e "s/{{BUDGET_TIME}}/$BUDGET_TIME/g" -e "s/{{BUDGET_TOKENS}}/$BUDGET_TOKENS/g" \
    "$TPL_DIR/$f.md" > "$DEST/$f.md"
done
# first usage checkpoint: registers this Claude Code session and opens the per-phase table
python3 "$SCRIPT_DIR/usage.py" "$DEST" --check >/dev/null 2>&1 || true
echo "[new-run] Created $STATE_DIR/ for run '$SLUG' ($MODE_NAME)"
echo "[new-run] Next: paste the user's request verbatim into $STATE_DIR/REQUEST.md, then write SPEC.md and DONE.md."
