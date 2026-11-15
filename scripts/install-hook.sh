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
STATUS="$SCRIPT_DIR/status.py"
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
CMD="f=\"$SCRIPT_REF\"; [ -f \"\$f\" ] && python3 \"\$f\" --hook || true # smart-long-run"

python3 - "$TARGET" "$ACTION" "$CMD" <<'PY'
import json, os, sys
target, action, cmd = sys.argv[1:]
MARK = "smart-long-run"
entry = {"hooks": [{"type": "command", "command": cmd}]}
if action == "print":
    print(json.dumps({"hooks": {"Stop": [{"hooks": entry["hooks"]}]}}, indent=2)); sys.exit(0)
data = {}
if os.path.exists(target):
    try:
        data = json.load(open(target, encoding="utf-8"))
    except Exception as e:
        print(f"[install-hook] {target} is not valid JSON ({e}); not touching it.", file=sys.stderr); sys.exit(1)
stop = data.setdefault("hooks", {}).setdefault("Stop", [])
def ours(g):
    return any(MARK in h.get("command", "") for h in g.get("hooks", []))
before = len(stop)
stop[:] = [g for g in stop if not ours(g)]
if action == "uninstall":
    if not stop:
        data["hooks"].pop("Stop")
    if not data["hooks"]:
        data.pop("hooks")
    print(f"[install-hook] Removed {before - len(stop)} smart-long-run hook(s) from {target}")
else:
    stop.append(entry)
    print(f"[install-hook] {'Updated' if before != len(stop) - 1 else 'Installed'} Stop hook in {target}")
os.makedirs(os.path.dirname(target), exist_ok=True)
json.dump(data, open(target, "w", encoding="utf-8"), indent=2, ensure_ascii=False)
open(target, "a").write("\n")
PY
[ "$ACTION" = "install" ] && echo "[install-hook] Restart Claude Code (or run /hooks) for it to take effect."
exit 0
