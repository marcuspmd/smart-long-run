#!/usr/bin/env bash
# Expose smart-long-run's goal mode and requirements interview as slash commands:
#   /long-run <task>    run a task unattended until it is verifiably done (references/goal.md)
#   /grill-me [task]    interview me on requirements and design (references/grill-me.md)
#   /long-run-dashboard open the live dashboard. With the prompt hook installed (install-hook.sh) it never
#                       reaches the model: the hook opens it and blocks the prompt (also /smart-long-run dashboard).
#                       Without the hook the command asks the model to run open-dashboard.mjs and nothing else.
#   /long-run-footprint what every request carries before any work (footprint.mjs) — same hook, same fallback.
# The commands are thin: they load the skill and point it at the protocol.
#
# The goal-mode command is NOT called /goal: Claude Code has a built-in /goal (a model-judged
# stop condition) and a command file with the same name would compete with it. An older
# smart-long-run goal.md / goal.toml written by this script is removed on install.
# In Claude Code the skill can also be called directly: /smart-long-run goal <task>.
#
# Usage:
#   bash install-commands.sh                  agent from env.mjs (config or detection), this project
#   bash install-commands.sh --env claude-code|gemini-cli
#   bash install-commands.sh --user           install for every project (~/.claude/commands or ~/.gemini/commands)
#   bash install-commands.sh --uninstall [--env ...] [--user]
#
# Never overwrites or removes a command file it did not write (marker: "smart-long-run").

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$SCRIPT_DIR/_node.sh"
ROOT="${PWD}"
ENVNAME=""; SCOPE="project"; ACTION="install"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --env)       [ $# -ge 2 ] || { echo "[install-commands] --env needs a value" >&2; exit 1; }; ENVNAME="$2"; shift 2 ;;
    --user)      SCOPE="user"; shift ;;
    --uninstall) ACTION="uninstall"; shift ;;
    -h|--help)   sed -n '2,18p' "$0"; exit 0 ;;
    *) echo "[install-commands] unknown option: $1" >&2; exit 1 ;;
  esac
done

[ -z "$ENVNAME" ] && { require_node install-commands; ENVNAME="$(node "$SCRIPT_DIR/env.mjs" --get environment --root "$ROOT")"; }
BASE="$ROOT"; [ "$SCOPE" = "user" ] && BASE="$HOME"

case "$ENVNAME" in
  claude-code) DIR="$BASE/.claude/commands"; EXT="md" ;;
  gemini-cli)  DIR="$BASE/.gemini/commands"; EXT="toml" ;;
  codex) echo "[install-commands] Codex: no command files needed — mention the skill (\$smart-long-run long run: <task>, \$smart-long-run grill me on …) or ask in plain words; it follows references/goal.md and grill-me.md."; exit 0 ;;
  *) echo "[install-commands] no slash-command files for environment '$ENVNAME': ask in plain words (\"long run: <task>\", \"grill me on …\") — the skill follows references/goal.md and grill-me.md."; exit 0 ;;
esac

write_cmd() { # write_cmd <name> <description> <hint> <body>
  local name="$1" desc="$2" hint="$3" body="$4" f="$DIR/$1.$EXT"
  if [ -f "$f" ] && ! grep -q "smart-long-run" "$f"; then
    echo "[install-commands] $f exists and is not ours — skipped (rename or remove it to use smart-long-run's /$name)"
    return
  fi
  mkdir -p "$DIR"
  if [ "$EXT" = "md" ]; then
    printf -- '---\ndescription: %s\nargument-hint: %s\n---\n<!-- smart-long-run: %s adapter -->\n%s\n\n$ARGUMENTS\n' \
      "$desc" "$hint" "$name" "$body" > "$f"
  else
    printf '# smart-long-run: %s adapter\ndescription = "%s"\nprompt = """\n%s\n\n{{args}}\n"""\n' \
      "$name" "$desc" "$body" > "$f"
  fi
  echo "[install-commands] Wrote /$name → $f"
}

remove_cmd() { # remove_cmd <name> [note]
  local f="$DIR/$1.$EXT"
  if [ -f "$f" ] && grep -q "smart-long-run" "$f"; then rm -f "$f"; echo "[install-commands] Removed $f${2:+ ($2)}"; fi
}

if [ "$ACTION" = "uninstall" ]; then
  remove_cmd long-run; remove_cmd grill-me; remove_cmd long-run-dashboard; remove_cmd long-run-footprint; remove_cmd goal; exit 0
fi

remove_cmd goal "replaced by /long-run"

write_cmd long-run "Run a task unattended until it is verifiably done (smart-long-run goal mode)" "<task>" \
"Use the smart-long-run skill in goal mode: follow its references/goal.md (continuity first, one short gate, never end the turn while the run is IN_PROGRESS), then the skill's phases until a final status (DONE, PARTIAL, BLOCKED or PAUSED).

Task:"

write_cmd grill-me "Interview me to lock requirements and design before a long run (smart-long-run)" "[task]" \
"Use the smart-long-run skill and run its grill-me interview: follow references/grill-me.md (recon first, decision tree, one decision at a time with a recommended answer, distill into SPEC.md and DONE.md, then the post_grill_me hook). If no task is given, grill the active run in .longrun/ (node scripts/status.mjs).

Task:"

write_cmd long-run-dashboard "Open the live dashboard of this project's runs (smart-long-run)" "" \
"Run \`node $SCRIPT_DIR/open-dashboard.mjs\` and answer with the URL it prints, nothing else. Do not read, change or report on any run; if a run is in progress, carry on with it right after.

"

write_cmd long-run-footprint "What every request carries before any work, and how to turn off what this project does not use (smart-long-run)" "" \
"Run \`node $SCRIPT_DIR/footprint.mjs\` and show its output as is, nothing else. Do not change any setting yourself: the user runs the disable commands it prints.

"

[ "$ENVNAME" = "claude-code" ] && echo "[install-commands] New commands appear in Claude Code right away (or after a restart)."
exit 0
