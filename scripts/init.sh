#!/usr/bin/env bash
# Initialize smart-long-run for a project: writes .ai/long-run.yml (detected commands,
# models for the agent in use, hooks, budget defaults) and seeds .ai/long-run-memory.md.
#
# The preferred path is the agent-guided init ("/smart-long-run init", see
# references/init-workflow.md); this script is the deterministic part it calls.
#
# Usage:
#   bash init.sh                      interactive (asks every question below)
#   bash init.sh --defaults           no questions; everything from flags or defaults
#   bash init.sh --language en        language for reports and state files (default pt-BR)
#   bash init.sh --mode lean          auto | lean | full (default auto)
#   bash init.sh --env claude-code    claude-code | antigravity | gemini-cli | codex | other | auto
#                                     (default: detected by env.mjs) — sets models.* for that agent
#   bash init.sh --hooks review       review: smart-plan-review after grill-me/plan and
#                                     smart-code-review after verification · none (default)
#   bash init.sh --budget-time 3h     default active-time budget per run (default: 4h; "none" = no limit)
#   bash init.sh --budget-tokens 5M   default token budget per run (default: 10M; "none" = no limit)
#   bash init.sh --max-agents 4       subagents at once (default 4)
#   bash init.sh --max-rounds 10      verification rounds before BLOCKED (default 10)
#   bash init.sh --handoff-context 150k  main-session context above which steps go to subagents ("none" = off)
#   bash init.sh --context-window 200k   the model's context window, for the dashboard (default: read from the agent)
#   bash init.sh --unversioned        state.versioned: false and the state dir goes to .gitignore
#   bash init.sh --criterion "..."    add an always_criteria entry (repeatable)
#   bash init.sh --no-auto-memory     memory.auto_update: false (only suggest learnings)
#   bash init.sh --companions install smart-code-review + smart-plan-review: install the missing ones
#                                     and init them here · init: only init the installed ones ·
#                                     skip (default with --defaults; interactive mode asks)
#   bash init.sh --global             write ~/.ai/long-run.yml instead (no command detection, no memory)
#   bash init.sh --force              overwrite an existing config
#   bash init.sh --detect             only print the detected commands and environment

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$SCRIPT_DIR/_node.sh"; require_node init
ROOT="${PWD}"
DEFAULTS=0; GLOBAL=0; FORCE=0; DETECT_ONLY=0; LANGUAGE=""; MODE=""; AUTO_MEM=""
ENVNAME=""; HOOKS=""; MAX_AGENTS=""; MAX_ROUNDS=""; HANDOFF=""; CTX_WINDOW=""; BUDGET_TIME=""; BUDGET_TOKENS=""; VERSIONED=""; CRITERIA=(); COMPANIONS=""

die() { echo "[init] $*" >&2; exit 1; }
need() { # need <flag> <value...>
  [ $# -ge 2 ] && [ -n "$2" ] && [[ "$2" != --* ]] || die "$1 needs a value (bash init.sh --help)"
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --defaults|-y)   DEFAULTS=1; shift ;;
    --global|-g)     GLOBAL=1; shift ;;
    --force|-f)      FORCE=1; shift ;;
    --detect)        DETECT_ONLY=1; shift ;;
    --language|-l)   need "$@"; LANGUAGE="$2"; shift 2 ;;
    --mode|-m)       need "$@"; MODE="$2"; shift 2 ;;
    --env|-e)        need "$@"; ENVNAME="$2"; shift 2 ;;
    --hooks)         need "$@"; HOOKS="$2"; shift 2 ;;
    --max-agents)    need "$@"; MAX_AGENTS="$2"; shift 2 ;;
    --max-rounds)    need "$@"; MAX_ROUNDS="$2"; shift 2 ;;
    --handoff-context) need "$@"; HANDOFF="$2"; shift 2 ;;
    --context-window)  need "$@"; CTX_WINDOW="$2"; shift 2 ;;
    --budget-time)   need "$@"; BUDGET_TIME="$2"; shift 2 ;;
    --budget-tokens) need "$@"; BUDGET_TOKENS="$2"; shift 2 ;;
    --criterion)     need "$@"; CRITERIA+=("$2"); shift 2 ;;
    --unversioned)   VERSIONED="false"; shift ;;
    --no-auto-memory) AUTO_MEM="false"; shift ;;
    --companions)    need "$@"; COMPANIONS="$2"; shift 2 ;;
    -h|--help)       sed -n '2,31p' "$0"; exit 0 ;;
    *) die "unknown option: $1 (bash init.sh --help)" ;;
  esac
done

# ---------- command detection ----------
TEST=""; LINT=""; TYPECHECK=""; BUILD=""
pm="npm"
[ -f "$ROOT/pnpm-lock.yaml" ] && pm="pnpm"
[ -f "$ROOT/yarn.lock" ] && pm="yarn"
{ [ -f "$ROOT/bun.lockb" ] || [ -f "$ROOT/bun.lock" ]; } && pm="bun"

has_json_script() { # has_json_script <file> <name>
  node -e 'try { const s = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).scripts || {};
    process.exit(Object.hasOwn(s, process.argv[2]) ? 0 : 1) } catch { process.exit(1) }' "$1" "$2" 2>/dev/null
}

if [ -f "$ROOT/package.json" ]; then
  has_json_script "$ROOT/package.json" test      && TEST="$pm test"
  has_json_script "$ROOT/package.json" lint      && LINT="$pm run lint"
  has_json_script "$ROOT/package.json" typecheck && TYPECHECK="$pm run typecheck"
  [ -z "$TYPECHECK" ] && has_json_script "$ROOT/package.json" type-check && TYPECHECK="$pm run type-check"
  has_json_script "$ROOT/package.json" build     && BUILD="$pm run build"
fi
if [ -f "$ROOT/composer.json" ]; then
  if has_json_script "$ROOT/composer.json" test; then [ -z "$TEST" ] && TEST="composer test"
  elif [ -f "$ROOT/artisan" ]; then [ -z "$TEST" ] && TEST="php artisan test"
  elif [ -x "$ROOT/vendor/bin/phpunit" ] || [ -f "$ROOT/phpunit.xml" ] || [ -f "$ROOT/phpunit.xml.dist" ]; then [ -z "$TEST" ] && TEST="vendor/bin/phpunit"; fi
  if [ -f "$ROOT/phpstan.neon" ] || [ -f "$ROOT/phpstan.neon.dist" ]; then [ -z "$TYPECHECK" ] && TYPECHECK="vendor/bin/phpstan analyse"; fi
  if [ -f "$ROOT/pint.json" ] || [ -x "$ROOT/vendor/bin/pint" ]; then [ -z "$LINT" ] && LINT="vendor/bin/pint --test"; fi
fi
if [ -f "$ROOT/pyproject.toml" ] || [ -f "$ROOT/requirements.txt" ] || [ -f "$ROOT/setup.py" ]; then
  if grep -qs "pytest" "$ROOT/pyproject.toml" "$ROOT/requirements.txt" "$ROOT/requirements-dev.txt" 2>/dev/null || [ -f "$ROOT/pytest.ini" ]; then
    [ -z "$TEST" ] && TEST="pytest"
  elif [ -d "$ROOT/tests" ]; then
    [ -z "$TEST" ] && TEST="python3 -m unittest discover -s tests"
  fi
  grep -qs "ruff" "$ROOT/pyproject.toml" && [ -z "$LINT" ] && LINT="ruff check ."
  grep -qs "mypy" "$ROOT/pyproject.toml" && [ -z "$TYPECHECK" ] && TYPECHECK="mypy ."
fi
[ -f "$ROOT/go.mod" ] && { [ -z "$TEST" ] && TEST="go test ./..."; [ -z "$BUILD" ] && BUILD="go build ./..."; [ -z "$LINT" ] && LINT="go vet ./..."; }
[ -f "$ROOT/Cargo.toml" ] && { [ -z "$TEST" ] && TEST="cargo test"; [ -z "$BUILD" ] && BUILD="cargo build"; [ -z "$LINT" ] && LINT="cargo clippy -- -D warnings"; }
if [ -f "$ROOT/Makefile" ]; then
  grep -qE '^test:' "$ROOT/Makefile" && [ -z "$TEST" ] && TEST="make test"
  grep -qE '^lint:' "$ROOT/Makefile" && [ -z "$LINT" ] && LINT="make lint"
  grep -qE '^build:' "$ROOT/Makefile" && [ -z "$BUILD" ] && BUILD="make build"
fi

DETECTED_ENV="$(node "$SCRIPT_DIR/env.mjs" --detect)"

if [ "$DETECT_ONLY" -eq 1 ]; then
  echo "test: ${TEST:-<none>}"; echo "lint: ${LINT:-<none>}"; echo "typecheck: ${TYPECHECK:-<none>}"; echo "build: ${BUILD:-<none>}"
  echo "environment: $DETECTED_ENV"
  exit 0
fi

if [ "$GLOBAL" -eq 1 ]; then
  CFG="$HOME/.ai/long-run.yml"; TEST=""; LINT=""; TYPECHECK=""; BUILD=""
else
  CFG="$ROOT/.ai/long-run.yml"
fi
if [ -f "$CFG" ] && [ "$FORCE" -ne 1 ]; then
  echo "[init] $CFG already exists (use --force to overwrite)."; exit 0
fi

no() { case "$1" in n|N|no|nao|não) return 0 ;; *) return 1 ;; esac; }

if [ "$DEFAULTS" -ne 1 ] && [ -t 0 ]; then
  read -r -p "Language for reports and state files [${LANGUAGE:-pt-BR}]: " a; LANGUAGE="${a:-${LANGUAGE:-pt-BR}}"
  read -r -p "Mode (auto/lean/full) [${MODE:-auto}]: " a; MODE="${a:-${MODE:-auto}}"
  read -r -p "Agent (claude-code/antigravity/gemini-cli/codex/other/auto) [${ENVNAME:-$DETECTED_ENV}]: " a; ENVNAME="${a:-${ENVNAME:-$DETECTED_ENV}}"
  if [ -z "$COMPANIONS" ] && [ "$GLOBAL" -ne 1 ]; then
    MISSING="$(bash "$SCRIPT_DIR/skills.sh" missing | tr '\n' ' ')"
    UNINIT="$(bash "$SCRIPT_DIR/skills.sh" uninitialized | tr '\n' ' ')"
    COMPANIONS="skip"
    if [ -n "${MISSING// /}" ]; then
      read -r -p "Not installed: ${MISSING% }. Install and initialize them for the review hooks? (Y/n): " a; no "$a" || COMPANIONS="install"
    elif [ -n "${UNINIT// /}" ]; then
      read -r -p "Not initialized in this project: ${UNINIT% }. Initialize them now? (Y/n): " a; no "$a" || COMPANIONS="init"
    fi
    [ "$COMPANIONS" != "skip" ] && [ -z "$HOOKS" ] && HOOKS="review"
  fi
  read -r -p "Review hooks: smart-plan-review after grill-me/plan, smart-code-review after verification (review/none) [${HOOKS:-none}]: " a; HOOKS="${a:-${HOOKS:-none}}"
  read -r -p "Default time budget per run (e.g. 3h; 'none' = no limit) [${BUDGET_TIME:-4h}]: " a; BUDGET_TIME="${a:-$BUDGET_TIME}"
  read -r -p "Default token budget per run (e.g. 5M; 'none' = no limit) [${BUDGET_TOKENS:-10M}]: " a; BUDGET_TOKENS="${a:-$BUDGET_TOKENS}"
  read -r -p "Subagents at once [${MAX_AGENTS:-4}]: " a; MAX_AGENTS="${a:-$MAX_AGENTS}"
  read -r -p "Verification rounds before BLOCKED [${MAX_ROUNDS:-10}]: " a; MAX_ROUNDS="${a:-$MAX_ROUNDS}"
  read -r -p "Main-session context above which steps go to subagents ('none' = off) [${HANDOFF:-150k}]: " a; HANDOFF="${a:-$HANDOFF}"
  read -r -p "Model context window, e.g. 200k or 1M (Enter = read it from the agent) [${CTX_WINDOW}]: " a; CTX_WINDOW="${a:-$CTX_WINDOW}"
  if [ -z "$VERSIONED" ] && [ "$GLOBAL" -ne 1 ]; then
    read -r -p "Commit the run state folder (.longrun/) to git? (Y/n): " a; no "$a" && VERSIONED="false"
  fi
  if [ -z "$AUTO_MEM" ]; then
    read -r -p "Write durable learnings to memory automatically at the end of each run? (Y/n): " a; no "$a" && AUTO_MEM="false"
  fi
  if [ "$GLOBAL" -ne 1 ]; then
    echo "Detected commands (press Enter to keep, '-' to clear):"
    read -r -p "  test [${TEST}]: " a; [ "$a" = "-" ] && TEST="" || TEST="${a:-$TEST}"
    read -r -p "  lint [${LINT}]: " a; [ "$a" = "-" ] && LINT="" || LINT="${a:-$LINT}"
    read -r -p "  typecheck [${TYPECHECK}]: " a; [ "$a" = "-" ] && TYPECHECK="" || TYPECHECK="${a:-$TYPECHECK}"
    read -r -p "  build [${BUILD}]: " a; [ "$a" = "-" ] && BUILD="" || BUILD="${a:-$BUILD}"
  fi
  while read -r -p "Extra done criterion for every run (empty to finish): " a && [ -n "$a" ]; do CRITERIA+=("$a"); done
fi
LANGUAGE="${LANGUAGE:-pt-BR}"; MODE="${MODE:-auto}"; ENVNAME="${ENVNAME:-$DETECTED_ENV}"; HOOKS="${HOOKS:-none}"
case "$MODE" in auto|lean|full) ;; *) die "invalid --mode '$MODE' (auto|lean|full)" ;; esac
case "$ENVNAME" in auto|claude-code|antigravity|gemini-cli|codex|other) ;; *) die "invalid --env '$ENVNAME' (claude-code|antigravity|gemini-cli|codex|other|auto)" ;; esac
case "$HOOKS" in review|none) ;; *) die "invalid --hooks '$HOOKS' (review|none)" ;; esac
COMPANIONS="${COMPANIONS:-skip}"
case "$COMPANIONS" in install|init|skip) ;; *) die "invalid --companions '$COMPANIONS' (install|init|skip)" ;; esac

ARGS=(--language "$LANGUAGE" --mode "$MODE" --env "$ENVNAME" --detected-env "$DETECTED_ENV" --hooks "$HOOKS"
      --test "$TEST" --lint "$LINT" --typecheck "$TYPECHECK" --build "$BUILD"
      --budget-time "$BUDGET_TIME" --budget-tokens "$BUDGET_TOKENS"
      --max-agents "$MAX_AGENTS" --max-rounds "$MAX_ROUNDS" --handoff-context "$HANDOFF" --context-window "$CTX_WINDOW")
[ "$VERSIONED" = "false" ] && ARGS+=(--unversioned)
[ "$AUTO_MEM" = "false" ] && ARGS+=(--no-auto-memory)
for c in "${CRITERIA[@]+"${CRITERIA[@]}"}"; do ARGS+=(--criterion "$c"); done
node "$SCRIPT_DIR/render_config.mjs" "$CFG" "${ARGS[@]}"
echo "[init] Wrote $CFG (environment: $ENVNAME, mode: $MODE, hooks: $HOOKS)"

if [ "$GLOBAL" -ne 1 ]; then
  # state dir out of git when not versioned
  if [ "$VERSIONED" = "false" ]; then
    SDIR="$(node "$SCRIPT_DIR/config_get.mjs" state.dir .longrun --root "$ROOT")"
    if ! grep -qsxE "/?${SDIR%/}/?" "$ROOT/.gitignore"; then
      { [ -s "$ROOT/.gitignore" ] && [ -n "$(tail -c1 "$ROOT/.gitignore")" ] && echo; echo "${SDIR%/}/"; } >> "$ROOT/.gitignore"
      echo "[init] Added ${SDIR%/}/ to .gitignore"
    fi
  fi

  # memory: re-seed the detected commands (drop stale ones from an earlier init)
  bash "$SCRIPT_DIR/manage-memory.sh" --init >/dev/null
  bash "$SCRIPT_DIR/manage-memory.sh" --remove "(detected by init)" --section "Project Commands" >/dev/null
  SEEDED=0
  for pair in "test:$TEST" "lint:$LINT" "typecheck:$TYPECHECK" "build:$BUILD"; do
    name="${pair%%:*}"; cmd="${pair#*:}"
    if [ -n "$cmd" ]; then
      bash "$SCRIPT_DIR/manage-memory.sh" --add --section "Project Commands" --entry "$name: \`$cmd\` (detected by init)" >/dev/null
      SEEDED=$((SEEDED+1))
    fi
  done
  MEMF="$(node "$SCRIPT_DIR/config_get.mjs" memory.file .ai/long-run-memory.md --root "$ROOT")"
  if [ "$SEEDED" -gt 0 ]; then echo "[init] Memory at $MEMF seeded with $SEEDED detected command(s)"
  else echo "[init] Memory at $MEMF created empty (no project commands detected — that is expected for a bare folder)"; fi

  # companion skills (review hooks): a failure here never undoes the config written above
  if [ "$COMPANIONS" != "skip" ]; then
    bash "$SCRIPT_DIR/skills.sh" "$COMPANIONS" || echo "[init] WARNING: companion skills step failed — re-run: bash $SCRIPT_DIR/skills.sh $COMPANIONS" >&2
  fi
  if [ "$HOOKS" = "review" ]; then
    MISSING="$(bash "$SCRIPT_DIR/skills.sh" missing | tr '\n' ' ')"
    [ -n "${MISSING// /}" ] && echo "[init] WARNING: review hooks need ${MISSING% } — bash $SCRIPT_DIR/skills.sh install" >&2
  fi

  case "$ENVNAME" in
    claude-code|gemini-cli|antigravity|codex)
      echo "[init] Optional: bash $SCRIPT_DIR/install-hook.sh --env $ENVNAME       # stop hook that keeps the run going until done" ;;
  esac
  case "$ENVNAME" in
    claude-code|gemini-cli)
      echo "[init] Optional: bash $SCRIPT_DIR/install-commands.sh --env $ENVNAME   # /long-run and /grill-me slash commands" ;;
  esac

  # context windows for the dashboard: what this machine's transcripts tell (never fails the init)
  node "$SCRIPT_DIR/context-window.mjs" 2>/dev/null | sed 's/^\[context-window\]/[init] context:/' || true
  if [ "$ENVNAME" = "claude-code" ] && ! grep -qs "statusline.mjs" "$ROOT/.claude/settings.local.json" "$HOME/.claude/settings.json"; then
    if [ "$DEFAULTS" -ne 1 ] && [ -t 0 ]; then
      read -r -p "Claude Code reports the context window only to the status line. Install one that records it for the dashboard (and shows ctx % + the run)? (Y/n): " a
      no "$a" || (cd "$ROOT" && bash "$SCRIPT_DIR/install-statusline.sh") || true
    else
      echo "[init] Optional: bash $SCRIPT_DIR/install-statusline.sh      # records each session's context window (dashboard: context used / free)"
    fi
  fi
fi
