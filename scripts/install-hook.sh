#!/usr/bin/env bash
# Install (or remove) the smart-long-run Stop hook in Claude Code settings.
# While a long run is IN_PROGRESS with open criteria, the hook stops Claude from ending its
# turn and tells it to continue from .longrun/STATE.md. It never blocks when there is no
# run, when the run is DONE/PARTIAL/BLOCKED/PAUSED/WAITING_USER, or after N forced continuations
# without progress (limits.max_hook_continues, default 30). Over the run's time/token budget it
# blocks at most twice more, telling Claude to pause the run (status PAUSED), then lets it stop.
#
# Usage:
#   bash install-hook.sh              project, personal: .claude/settings.local.json (default)
#   bash install-hook.sh --shared     project, versioned: .claude/settings.json
#   bash install-hook.sh --user       every project: ~/.claude/settings.json
#   bash install-hook.sh --uninstall [--shared|--user]
#   bash install-hook.sh --print      only print the hook JSON

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$SCRIPT_DIR/_node.sh"; require_node install-hook
STATUS="$SCRIPT_DIR/status.mjs"
ROOT="${PWD}"
TARGET="$ROOT/.claude/settings.local.json"
ACTION="install"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --shared)    TARGET="$ROOT/.claude/settings.json"; shift ;;
    --user)      TARGET="$HOME/.claude/settings.json"; shift ;;
    --uninstall) ACTION="uninstall"; shift ;;
    --print)     ACTION="print"; shift ;;
    *) shift ;;
  esac
done

# Prefer a path relative to the project when the skill lives inside it (portable for teammates)
case "$STATUS" in
  "$ROOT"/*) SCRIPT_REF="\$CLAUDE_PROJECT_DIR/${STATUS#"$ROOT"/}" ;;
  *)         SCRIPT_REF="$STATUS" ;;
esac
# Absolute node path: hooks may run with a PATH that lacks nvm/fnm (desktop app, IDE). Falls back
# to `node` on PATH when that path does not exist (e.g. a teammate's machine with --shared).
NODE_BIN="$(command -v node)"
CMD="f=\"$SCRIPT_REF\"; n=\"$NODE_BIN\"; [ -x \"\$n\" ] || n=node; [ -f \"\$f\" ] && \"\$n\" \"\$f\" --hook || true # smart-long-run"

node - "$TARGET" "$ACTION" "$CMD" <<'JS'
const fs = require("fs");
const path = require("path");
const [target, action, cmd] = process.argv.slice(2);
const MARK = "smart-long-run";
const entry = { hooks: [{ type: "command", command: cmd }] };
if (action === "print") {
  console.log(JSON.stringify({ hooks: { Stop: [entry] } }, null, 2));
  process.exit(0);
}
let data = {};
if (fs.existsSync(target)) {
  try {
    data = JSON.parse(fs.readFileSync(target, "utf8"));
  } catch (e) {
    console.error(`[install-hook] ${target} is not valid JSON (${e.message}); not touching it.`);
    process.exit(1);
  }
}
data.hooks ??= {};
data.hooks.Stop ??= [];
const ours = (g) => (g.hooks || []).some((h) => String(h.command || "").includes(MARK));
const before = data.hooks.Stop.length;
data.hooks.Stop = data.hooks.Stop.filter((g) => !ours(g));
const removed = before - data.hooks.Stop.length;
if (action === "uninstall") {
  if (!data.hooks.Stop.length) delete data.hooks.Stop;
  if (!Object.keys(data.hooks).length) delete data.hooks;
  console.log(`[install-hook] Removed ${removed} smart-long-run hook(s) from ${target}`);
} else {
  data.hooks.Stop.push(entry);
  console.log(`[install-hook] ${removed ? "Updated" : "Installed"} Stop hook in ${target}`);
}
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.writeFileSync(target, JSON.stringify(data, null, 2) + "\n", "utf8");
JS
[ "$ACTION" = "install" ] && echo "[install-hook] Restart Claude Code (or run /hooks) for it to take effect."
exit 0
