#!/usr/bin/env bash
# Claude Code only: a status line that records each session's context window for the dashboard
# (Claude Code gives the window size to the status line and nowhere else) and shows
# "ctx 41% · 410k/1M · long-run <run> (<phase>)".
#
#   bash install-statusline.sh               this project (.claude/settings.local.json)
#   bash install-statusline.sh --user        every project (~/.claude/settings.json)
#   bash install-statusline.sh --uninstall [--user]
#
# A status line that is not ours is never replaced.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$SCRIPT_DIR/_node.sh"; require_node install-statusline
TARGET="${PWD}/.claude/settings.local.json"; ACTION="install"
for a in "$@"; do
  case "$a" in
    --user) TARGET="$HOME/.claude/settings.json" ;;
    --uninstall) ACTION="uninstall" ;;
    -h|--help) sed -n '2,10p' "$0"; exit 0 ;;
  esac
done
NODE_BIN="$(command -v node)"
CMD="\"$NODE_BIN\" \"$SCRIPT_DIR/statusline.mjs\" # smart-long-run"
node - "$TARGET" "$ACTION" "$CMD" <<'JS'
const fs = require("fs"), path = require("path");
const [file, action, cmd] = process.argv.slice(2);
let s = {};
try { s = JSON.parse(fs.readFileSync(file, "utf8")); } catch { s = {}; }
const ours = (x) => String(x?.command || "").includes("smart-long-run");
if (action === "uninstall") {
  if (ours(s.statusLine)) { delete s.statusLine; fs.writeFileSync(file, JSON.stringify(s, null, 2) + "\n"); console.log(`[statusline] removed from ${file}`); }
  else console.log(`[statusline] nothing of ours in ${file}`);
  process.exit(0);
}
if (s.statusLine && !ours(s.statusLine)) {
  console.error(`[statusline] ${file} already has a status line (${s.statusLine.command || s.statusLine.type}) — left as is. ` +
    "Set context_window in .ai/long-run.yml instead, or remove that status line first.");
  process.exit(1);
}
s.statusLine = { type: "command", command: cmd, padding: 0 };
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, JSON.stringify(s, null, 2) + "\n");
console.log(`[statusline] installed in ${file} — the dashboard now gets each session's context window`);
JS
