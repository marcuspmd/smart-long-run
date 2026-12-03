#!/usr/bin/env bash
# Create the state folder for a new long run from the templates.
# If a finished run (DONE/PARTIAL/BLOCKED) is already there, it is archived first.
# An unfinished run is never overwritten unless --force (then it is archived as "interrupted").
#
# Usage:
#   bash new-run.sh <slug> [--force] [--dir .longrun] [--lean | --full] [--per-run | --no-per-run]
#     --lean         lighter ceremony (one-session tasks) — PLAN.md is still created: every run has a plan
#     --full         work that spans sessions or has milestones
#                    neither → config `mode`: lean → lean, full → full, auto → lean
#     --per-run      store artifacts in dedicated folder .longrun/<slug> (default)
#     --no-per-run   store artifacts directly in .longrun (legacy flat mode)
#
# Reads mode, state.dir, state.per_run_dir, state.archive, limits.max_verification_rounds,
# limits.max_duration and limits.max_tokens from .ai/long-run.yml.
# The budget written to STATE.md is the config default — 4h / 10M tokens when the config sets
# none ("none" or 0 in the config = no limit); the gate may change it.
# The session that runs this script is attached to the run (scripts/session.mjs): it is the one
# the stop hook holds and usage.mjs counts.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$SCRIPT_DIR/_node.sh"; require_node new-run
TPL_DIR="$SCRIPT_DIR/../assets/templates"
ROOT="${PWD}"
SLUG=""
FORCE=0
LEAN=""
STATE_DIR=""
PER_RUN=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --force|-f)   FORCE=1; shift ;;
    --lean)       LEAN=1; shift ;;
    --full)       LEAN=0; shift ;;
    --dir|-d)     STATE_DIR="${2:-}"; shift 2 ;;
    --per-run)    PER_RUN="true"; shift ;;
    --no-per-run) PER_RUN="false"; shift ;;
    -*)           echo "unknown option: $1" >&2; exit 1 ;;
    *)            SLUG="$1"; shift ;;
  esac
done

[ -z "$SLUG" ] && { echo "usage: new-run.sh <slug> [--force] [--lean|--full] [--dir <path>] [--per-run|--no-per-run]" >&2; exit 1; }
SLUG="$(echo "$SLUG" | tr '[:upper:]' '[:lower:]' | sed -E 's/[^a-z0-9]+/-/g; s/^-+|-+$//g' | cut -c1-48)"

cfg() { node "$SCRIPT_DIR/config_get.mjs" "$1" "$2" --root "$ROOT"; }  # section-aware lookup

BASE_DIR="$STATE_DIR"
[ -z "$BASE_DIR" ] && BASE_DIR="$(cfg state.dir .longrun)"
[ -z "$PER_RUN" ] && PER_RUN="$(cfg state.per_run_dir true)"

if [ -z "$LEAN" ]; then
  case "$(cfg mode auto)" in full) LEAN=0 ;; *) LEAN=1 ;; esac
fi
ARCHIVE="$(cfg state.archive true)"
MAX_ROUNDS="$(cfg limits.max_verification_rounds 5)"
no_limit() { case "$(echo "$1" | tr '[:upper:]' '[:lower:]')" in 0|none|no|off|false|-|nenhum|sem) return 0 ;; *) return 1 ;; esac; }
BUDGET_TIME="$(cfg limits.max_duration 4h)"; no_limit "$BUDGET_TIME" && BUDGET_TIME="none"
BUDGET_TOKENS="$(cfg limits.max_tokens 10M)"; no_limit "$BUDGET_TOKENS" && BUDGET_TOKENS="none"
MODE_NAME="$( [ "$LEAN" -eq 1 ] && echo lean || echo full )"

# Resolve target destination: if per-run is enabled, use BASE_DIR/SLUG unless explicit dir ended in SLUG
if [ "$PER_RUN" = "true" ] || [ "$PER_RUN" = "1" ]; then
  if [[ "$BASE_DIR" != *"/$SLUG" && "$BASE_DIR" != "$SLUG" ]]; then
    DEST="$ROOT/$BASE_DIR/$SLUG"
    REL_DEST="$BASE_DIR/$SLUG"
  else
    DEST="$ROOT/$BASE_DIR"
    REL_DEST="$BASE_DIR"
  fi
  # Track latest/current run slug in base dir
  mkdir -p "$ROOT/$BASE_DIR"
  echo "$SLUG" > "$ROOT/$BASE_DIR/current"
else
  DEST="$ROOT/$BASE_DIR"
  REL_DEST="$BASE_DIR"
fi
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
        echo "[new-run] An unfinished run is in $REL_DEST/ (status: ${STATUS:-?})." >&2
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
  echo "[new-run] Archived previous run to $REL_DEST/archive/$(basename "$TARGET")"
  echo "[new-run] (Run History in memory has no path; archives are found by slug under $REL_DEST/archive/)"
fi

mkdir -p "$DEST"
for f in REQUEST SPEC DONE STATE LOG PLAN; do
  sed -e "s/{{SLUG}}/$SLUG/g" -e "s/{{DATE}}/$NOW/g" -e "s/{{MAX_ROUNDS}}/$MAX_ROUNDS/g" -e "s/{{MODE}}/$MODE_NAME/g" \
    -e "s/{{BUDGET_TIME}}/$BUDGET_TIME/g" -e "s/{{BUDGET_TOKENS}}/$BUDGET_TOKENS/g" \
    "$TPL_DIR/$f.md" > "$DEST/$f.md"
done
# the session creating the run owns it: the stop hook holds only attached sessions and usage.mjs
# counts only them. Without a session id in this shell it prints a one-time attach line instead.
node "$SCRIPT_DIR/session.mjs" attach "$DEST" || true
# first usage checkpoint: opens the per-phase table
node "$SCRIPT_DIR/usage.mjs" "$DEST" --check >/dev/null 2>&1 || true

# Stop hook already installed (D15: never install from nothing) but companions missing (an older install):
# complete them in the same scope and say so in the LOG. Never fails the run creation.
HOOKS_PLAN="$(node --input-type=module -e '
const { resolveEnvironment, missingHooks, hookFiles, liveHookScripts } = await import((await import("node:url")).pathToFileURL(process.argv[1] + "/env.mjs").href);
const root = process.argv[2];
try {
  const env = resolveEnvironment(root)[0];
  const miss = missingHooks(root, env);
  if (miss.length) {
    const live = (f) => liveHookScripts(f, root).some((s) => /stop-hook\.mjs$/.test(s));
    const files = hookFiles(root, env);
    const flag = env === "claude-code" && !live(files[0]) && live(files[1]) ? "--shared" : "-";
    if (live(files[0]) || flag === "--shared") console.log(env + "\t" + flag + "\t" + miss.join(", "));
  }
} catch {}
' "$SCRIPT_DIR" "$ROOT" 2>/dev/null || true)"
if [ -n "$HOOKS_PLAN" ]; then
  IFS=$'\t' read -r H_ENV H_FLAG H_LIST <<< "$HOOKS_PLAN"
  [ "$H_FLAG" = "-" ] && H_FLAG=""
  # shellcheck disable=SC2086
  if (cd "$ROOT" && bash "$SCRIPT_DIR/install-hook.sh" --env "$H_ENV" $H_FLAG >/dev/null 2>&1); then
    node "$SCRIPT_DIR/log.mjs" "$DEST" "hooks completed: $H_LIST" >/dev/null 2>&1 || true
    echo "[new-run] hooks completed: $H_LIST"
  fi
fi

echo "[new-run] Created $REL_DEST/ for run '$SLUG' ($MODE_NAME)"
echo "[new-run] Budget: time $BUDGET_TIME · tokens $BUDGET_TOKENS (confirm or change it at the gate)"
echo "[new-run] Next: paste the user's request verbatim into $REL_DEST/REQUEST.md, then write SPEC.md and DONE.md."
echo "[new-run] After the gate: node $SCRIPT_DIR/plan.mjs $REL_DEST draft  (stages: parallel / sequential), then detail every step."
