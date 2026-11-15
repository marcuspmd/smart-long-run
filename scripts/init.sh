#!/usr/bin/env bash
# Initialize smart-long-run for a project: writes .ai/long-run.yml (with detected
# test/lint/typecheck/build commands) and seeds .ai/long-run-memory.md.
#
# The preferred path is the agent-guided init ("/smart-long-run init", see
# references/init-workflow.md); this script is the deterministic part it calls.
#
# Usage:
#   bash init.sh                      interactive (asks language, mode, memory auto-update)
#   bash init.sh --defaults           no questions; language from --language or pt-BR
#   bash init.sh --language en        set language
#   bash init.sh --mode lean          auto | lean | full (default auto)
#   bash init.sh --no-auto-memory     memory.auto_update: false (only suggest learnings)
#   bash init.sh --global             write ~/.ai/long-run.yml instead (no command detection)
#   bash init.sh --force              overwrite an existing config
#   bash init.sh --detect             only print the detected commands

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TPL="$SCRIPT_DIR/../assets/templates/long-run.yml"
ROOT="${PWD}"
DEFAULTS=0; GLOBAL=0; FORCE=0; DETECT_ONLY=0; LANGUAGE=""; MODE=""; AUTO_MEM=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --defaults|-y) DEFAULTS=1; shift ;;
    --global|-g)   GLOBAL=1; shift ;;
    --force|-f)    FORCE=1; shift ;;
    --detect)      DETECT_ONLY=1; shift ;;
    --language|-l) LANGUAGE="${2:-}"; shift 2 ;;
    --mode|-m)     MODE="${2:-}"; shift 2 ;;
    --no-auto-memory) AUTO_MEM="false"; shift ;;
    *) shift ;;
  esac
done

# ---------- command detection ----------
TEST=""; LINT=""; TYPECHECK=""; BUILD=""
pm="npm"
[ -f "$ROOT/pnpm-lock.yaml" ] && pm="pnpm"
[ -f "$ROOT/yarn.lock" ] && pm="yarn"
[ -f "$ROOT/bun.lockb" ] || [ -f "$ROOT/bun.lock" ] && pm="bun"

has_json_script() { # has_json_script <file> <name>
  python3 - "$1" "$2" <<'PY' 2>/dev/null
import json, sys
try:
    s = json.load(open(sys.argv[1])).get("scripts", {})
except Exception:
    sys.exit(1)
sys.exit(0 if sys.argv[2] in s else 1)
PY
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

if [ "$DETECT_ONLY" -eq 1 ]; then
  echo "test: ${TEST:-<none>}"; echo "lint: ${LINT:-<none>}"; echo "typecheck: ${TYPECHECK:-<none>}"; echo "build: ${BUILD:-<none>}"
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

if [ "$DEFAULTS" -ne 1 ] && [ -t 0 ]; then
  read -r -p "Language for reports and state files [${LANGUAGE:-pt-BR}]: " a; LANGUAGE="${a:-${LANGUAGE:-pt-BR}}"
  read -r -p "Mode (auto/lean/full) [${MODE:-auto}]: " a; MODE="${a:-${MODE:-auto}}"
  if [ -z "$AUTO_MEM" ]; then
    read -r -p "Write durable learnings to memory automatically at the end of each run? (Y/n): " a
    case "$a" in n|N|no|nao|não) AUTO_MEM="false" ;; esac
  fi
  if [ "$GLOBAL" -ne 1 ]; then
    echo "Detected commands (press Enter to keep, '-' to clear):"
    read -r -p "  test [${TEST}]: " a; [ "$a" = "-" ] && TEST="" || TEST="${a:-$TEST}"
    read -r -p "  lint [${LINT}]: " a; [ "$a" = "-" ] && LINT="" || LINT="${a:-$LINT}"
    read -r -p "  typecheck [${TYPECHECK}]: " a; [ "$a" = "-" ] && TYPECHECK="" || TYPECHECK="${a:-$TYPECHECK}"
    read -r -p "  build [${BUILD}]: " a; [ "$a" = "-" ] && BUILD="" || BUILD="${a:-$BUILD}"
  fi
fi
LANGUAGE="${LANGUAGE:-pt-BR}"; MODE="${MODE:-auto}"; AUTO_MEM="${AUTO_MEM:-true}"
case "$MODE" in auto|lean|full) ;; *) echo "[init] invalid --mode '$MODE' (auto|lean|full)" >&2; exit 1 ;; esac

mkdir -p "$(dirname "$CFG")"
python3 - "$TPL" "$CFG" "$LANGUAGE" "$MODE" "$AUTO_MEM" "$TEST" "$LINT" "$TYPECHECK" "$BUILD" <<'PY'
import sys
tpl, out, lang, mode, auto_mem, t, l, tc, b = sys.argv[1:]
s = open(tpl, encoding="utf-8").read()
for k, v in {"{{LANGUAGE}}": lang, "{{CMD_TEST}}": t, "{{CMD_LINT}}": l, "{{CMD_TYPECHECK}}": tc, "{{CMD_BUILD}}": b}.items():
    s = s.replace(k, v.replace('"', '\\"'))
s = s.replace('mode: "auto"', f'mode: "{mode}"', 1)
s = s.replace("auto_update: true ", f"auto_update: {auto_mem} ", 1)
open(out, "w", encoding="utf-8").write(s)
PY
echo "[init] Wrote $CFG"

if [ "$GLOBAL" -ne 1 ]; then
  bash "$SCRIPT_DIR/manage-memory.sh" --init >/dev/null
  SEEDED=0
  for pair in "test:$TEST" "lint:$LINT" "typecheck:$TYPECHECK" "build:$BUILD"; do
    name="${pair%%:*}"; cmd="${pair#*:}"
    if [ -n "$cmd" ]; then
      bash "$SCRIPT_DIR/manage-memory.sh" --add --section "Project Commands" --entry "$name: \`$cmd\` (detected by init)" >/dev/null
      SEEDED=$((SEEDED+1))
    fi
  done
  MEMF="$(python3 "$SCRIPT_DIR/config_get.py" memory.file .ai/long-run-memory.md --root "$ROOT")"
  if [ "$SEEDED" -gt 0 ]; then echo "[init] Memory at $MEMF seeded with $SEEDED detected command(s)"
  else echo "[init] Memory at $MEMF created empty (no project commands detected — that is expected for a bare folder)"; fi
  echo "[init] Optional (Claude Code): bash $SCRIPT_DIR/install-hook.sh   # Stop hook that keeps the run going until done"
fi
