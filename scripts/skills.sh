#!/usr/bin/env bash
# Companion skills of smart-long-run: smart-code-review and smart-plan-review (the review hooks).
# Finds them on disk, installs the missing ones, initializes them in this project and upgrades
# every installed one (smart-long-run included) through the `skills` CLI (npx skills).
#
# Usage:
#   bash skills.sh status [--json]           installed? where? initialized in this project?
#   bash skills.sh install [--global] [name...]
#                                            install the missing companions (default: both), then init them here
#   bash skills.sh init [--force] [name...]  run each installed companion's init.sh --defaults in this project
#                                            (skipped when its config already exists, unless --force)
#   bash skills.sh upgrade [--global|--project]
#                                            update smart-long-run and the installed companions to the latest version
#
# Env: SKILLS_CLI overrides the CLI command (default: "npx -y skills").

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SKILL_DIR="$(dirname "$SCRIPT_DIR")"
ROOT="${PWD}"
OWNER="marcuspmd"
COMPANIONS=(smart-code-review smart-plan-review)
SKILLS_CLI="${SKILLS_CLI:-npx -y skills}"

die() { echo "[skills] $*" >&2; exit 1; }

is_companion() { case "$1" in smart-code-review|smart-plan-review) return 0 ;; *) return 1 ;; esac; }

# Project config written by each companion's init.sh
config_of() { # config_of <name> → first existing config path, or nothing
  local base
  case "$1" in
    smart-code-review) base="review" ;;
    smart-plan-review) base="plan-review" ;;
  esac
  for f in "$ROOT/.ai/$base.yml" "$ROOT/.ai/$base.yaml"; do
    [ -f "$f" ] && { echo "$f"; return 0; }
  done
  return 0
}

# Where a skill is installed: next to this skill (same installer), then the project, then the user
find_skill() { # find_skill <name> → directory holding its SKILL.md, or nothing
  local name="$1" d sibling=""
  # next to this skill only when it sits in a skills folder (not a development checkout)
  [ "$(basename "$(dirname "$SKILL_DIR")")" = "skills" ] && sibling="$(dirname "$SKILL_DIR")/$name"
  for d in ${sibling:+"$sibling"} \
           "$ROOT/.claude/skills/$name" "$ROOT/.agents/skills/$name" "$ROOT/.agent/skills/$name" "$ROOT/.gemini/skills/$name" \
           "$HOME/.claude/skills/$name" "$HOME/.agents/skills/$name" "$HOME/.agent/skills/$name" "$HOME/.gemini/skills/$name"; do
    [ -f "$d/SKILL.md" ] && { (cd "$d" && pwd -P); return 0; }
  done
  return 0
}

cli() { # cli <args...> — the skills CLI, word-split on purpose
  # shellcheck disable=SC2086
  $SKILLS_CLI "$@"
}

ACTION="${1:-status}"; [ $# -gt 0 ] && shift
SCOPE=""; FORCE=0; JSON=0; NAMES=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --global|-g)  SCOPE="-g"; shift ;;
    --project|-p) SCOPE="-p"; shift ;;
    --force|-f)   FORCE=1; shift ;;
    --json)       JSON=1; shift ;;
    -h|--help)    sed -n '2,15p' "$0"; exit 0 ;;
    -*)           die "unknown option: $1 (bash skills.sh --help)" ;;
    *)            is_companion "$1" || die "unknown companion '$1' (smart-code-review | smart-plan-review)"
                  NAMES+=("$1"); shift ;;
  esac
done
[ ${#NAMES[@]} -eq 0 ] && NAMES=("${COMPANIONS[@]}")

init_one() { # init_one <name>
  local name="$1" dir cfg
  dir="$(find_skill "$name")"
  [ -n "$dir" ] || { echo "[skills] $name is not installed (bash skills.sh install $name)"; return 1; }
  cfg="$(config_of "$name")"
  if [ -n "$cfg" ] && [ "$FORCE" -ne 1 ]; then
    echo "[skills] $name already initialized ($cfg)"; return 0
  fi
  [ -f "$dir/scripts/init.sh" ] || { echo "[skills] $name has no scripts/init.sh; run '/$name init' in the agent"; return 1; }
  local args=(--defaults); [ "$FORCE" -eq 1 ] && args+=(--force)
  (cd "$ROOT" && bash "$dir/scripts/init.sh" "${args[@]}") || { echo "[skills] $name init failed" >&2; return 1; }
  echo "[skills] Initialized $name in $ROOT"
}

case "$ACTION" in
  missing) # names not installed, one per line (used by init.sh)
    for n in "${NAMES[@]}"; do [ -z "$(find_skill "$n")" ] && echo "$n"; done; exit 0 ;;
  uninitialized) # installed here or globally but without a config in this project (used by init.sh)
    for n in "${NAMES[@]}"; do [ -n "$(find_skill "$n")" ] && [ -z "$(config_of "$n")" ] && echo "$n"; done; exit 0 ;;

  status)
    if [ "$JSON" -eq 1 ]; then
      printf '{'
      sep=""
      for n in "${NAMES[@]}"; do
        dir="$(find_skill "$n")"; cfg="$(config_of "$n")"
        printf '%s"%s": {"installed": %s, "path": "%s", "initialized": %s, "config": "%s"}' "$sep" "$n" \
          "$([ -n "$dir" ] && echo true || echo false)" "$dir" "$([ -n "$cfg" ] && echo true || echo false)" "$cfg"
        sep=", "
      done
      printf '}\n'
    else
      for n in "${NAMES[@]}"; do
        dir="$(find_skill "$n")"; cfg="$(config_of "$n")"
        if [ -z "$dir" ]; then echo "$n: not installed — bash $SCRIPT_DIR/skills.sh install $n"
        elif [ -z "$cfg" ]; then echo "$n: installed ($dir), not initialized here — bash $SCRIPT_DIR/skills.sh init $n"
        else echo "$n: installed ($dir), initialized ($cfg)"; fi
      done
    fi
    ;;

  install)
    rc=0
    for n in "${NAMES[@]}"; do
      if [ -n "$(find_skill "$n")" ]; then
        echo "[skills] $n already installed ($(find_skill "$n"))"
      else
        echo "[skills] Installing $n ($OWNER/$n)…"
        # shellcheck disable=SC2086
        cli add "$OWNER/$n" $SCOPE -y || { echo "[skills] install of $n failed — try: npx skills add $OWNER/$n $SCOPE" >&2; rc=1; continue; }
        [ -n "$(find_skill "$n")" ] || { echo "[skills] $n installed but not found in a known skills folder; run its init by hand" >&2; rc=1; continue; }
      fi
      init_one "$n" || rc=1
    done
    exit "$rc"
    ;;

  init)
    rc=0
    for n in "${NAMES[@]}"; do init_one "$n" || rc=1; done
    exit "$rc"
    ;;

  upgrade|update)
    TARGETS=(smart-long-run)
    for n in "${COMPANIONS[@]}"; do [ -n "$(find_skill "$n")" ] && TARGETS+=("$n"); done
    echo "[skills] Upgrading: ${TARGETS[*]}"
    # shellcheck disable=SC2086
    cli update "${TARGETS[@]}" $SCOPE -y || die "upgrade failed — try: npx skills update ${TARGETS[*]} $SCOPE"
    echo "[skills] Done. Restart the agent session to load the new versions."
    ;;

  *) die "unknown action '$ACTION' (status | install | init | upgrade)" ;;
esac
