#!/usr/bin/env bash
# Register smart-long-run's MCP server (scripts/mcp-server.mjs): runs as tasks, notes, and the gate as a form.
#
# Usage:
#   bash install-mcp.sh                       agent from env.mjs, this project
#   bash install-mcp.sh --env claude-code|gemini-cli
#   bash install-mcp.sh --print               print the config for every agent, change nothing
#   bash install-mcp.sh --uninstall [--env …]
#
# Claude Code: .mcp.json · Gemini CLI: .gemini/settings.json (both merged, other servers kept).
# Codex and Antigravity: prints the block to add (their config is user-wide).
# Never touches a server entry named "smart-long-run" that does not run mcp-server.mjs.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$SCRIPT_DIR/_node.sh"
ROOT="${PWD}"
ENVNAME=""; ACTION="install"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --env)       [ $# -ge 2 ] || { echo "[install-mcp] --env needs a value" >&2; exit 1; }; ENVNAME="$2"; shift 2 ;;
    --print)     ACTION="print"; shift ;;
    --uninstall) ACTION="uninstall"; shift ;;
    -h|--help)   sed -n '2,12p' "$0"; exit 0 ;;
    *) echo "[install-mcp] unknown option: $1" >&2; exit 1 ;;
  esac
done

require_node install-mcp
SERVER="$SCRIPT_DIR/mcp-server.mjs"

if [ "$ACTION" = "print" ]; then
  cat <<TXT
Claude Code (.mcp.json) and Gemini CLI (.gemini/settings.json):
  { "mcpServers": { "smart-long-run": { "command": "node", "args": ["$SERVER", "--project", "$ROOT"] } } }
Claude Code, every project:
  claude mcp add --scope user smart-long-run -- node "$SERVER"
Codex (~/.codex/config.toml):
  [mcp_servers.smart-long-run]
  command = "node"
  args = ["$SERVER"]
Antigravity (MCP servers settings, mcp_config.json):
  { "mcpServers": { "smart-long-run": { "command": "node", "args": ["$SERVER", "--project", "$ROOT"] } } }
Without --project the server works on the folder the agent starts it in.
TXT
  exit 0
fi

[ -z "$ENVNAME" ] && ENVNAME="$(node "$SCRIPT_DIR/env.mjs" --get environment --root "$ROOT")"
case "$ENVNAME" in
  claude-code) FILE="$ROOT/.mcp.json" ;;
  gemini-cli)  FILE="$ROOT/.gemini/settings.json" ;;
  *) echo "[install-mcp] '$ENVNAME': add the server by hand —"; exec bash "$0" --print ;;
esac

node - "$FILE" "$SERVER" "$ROOT" "$ACTION" <<'JS'
const fs = require("fs"), path = require("path");
const [file, server, root, action] = process.argv.slice(2);
let cfg = {};
if (fs.existsSync(file)) {
  try { cfg = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (e) { console.error(`[install-mcp] ${file} is not valid JSON — fix it first (${e.message})`); process.exit(1); }
}
cfg.mcpServers = cfg.mcpServers || {};
const cur = cfg.mcpServers["smart-long-run"];
const ours = !cur || (cur.args || []).some((a) => String(a).endsWith("mcp-server.mjs"));
if (!ours) { console.log(`[install-mcp] ${file} has a "smart-long-run" server that is not ours — left alone`); process.exit(0); }
if (action === "uninstall") {
  if (!cur) { console.log(`[install-mcp] not installed in ${file}`); process.exit(0); }
  delete cfg.mcpServers["smart-long-run"];
} else {
  cfg.mcpServers["smart-long-run"] = { command: "node", args: [server, "--project", root] };
}
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + "\n");
console.log(`[install-mcp] ${action === "uninstall" ? "removed from" : "registered in"} ${file}` +
  (action === "uninstall" ? "" : " — start a new agent session (Claude Code asks once to trust a project .mcp.json server)"));
JS
