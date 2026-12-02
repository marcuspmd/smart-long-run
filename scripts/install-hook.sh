#!/usr/bin/env bash
# Install (or remove) the smart-long-run stop hook for the agent in use.
# While a long run is IN_PROGRESS with open criteria, the hook keeps the session that owns the
# run from ending its turn and tells it to continue from STATE.md. It never touches a session
# that is not attached to the run, never blocks on PARTIAL/BLOCKED/PAUSED/WAITING_USER, and gives
# up after N forced continuations without progress (limits.max_hook_continues, default 30) or
# limits.max_hook_continues_total in all (default 200). Details: scripts/stop-hook.mjs.
#
#   agent         events                  project file                    --user file
#   claude-code   Stop + PreToolUse       .claude/settings.local.json     ~/.claude/settings.json
#                 + PostToolUse
#                 + UserPromptSubmit
#                 + SessionStart
#                                         (--shared: .claude/settings.json)
#   gemini-cli    AfterAgent              .gemini/settings.json           ~/.gemini/settings.json
#   antigravity   Stop + PreToolUse       .agents/hooks.json              ~/.gemini/config/hooks.json
#   codex         Stop + Pre/PostToolUse  .codex/hooks.json               ${CODEX_HOME:-~/.codex}/hooks.json
# PreToolUse runs edit-guard.mjs: the main session may not write the files of a parallel step; Claude Code and
# Codex also get spawn-hook.mjs on the subagent tool (every spawn logged with its model; a too-strong one refused).
# Claude Code also gets prompt-hook.mjs on UserPromptSubmit: a message after a run ended is linked back to it.
# Claude Code and Codex get inbox-hook.mjs on PostToolUse: the user's dashboard notes reach the main session at its
# next tool call (inbox.mjs).
#
# Usage:
#   bash install-hook.sh                    agent from env.mjs (config or detection), this project
#   bash install-hook.sh --env claude-code|gemini-cli|antigravity|codex
#   bash install-hook.sh --shared           Claude Code only: the versioned .claude/settings.json
#   bash install-hook.sh --user             every project
#   bash install-hook.sh --uninstall [--env …] [--shared|--user]
#   bash install-hook.sh --print            only print the hook JSON

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$SCRIPT_DIR/_node.sh"; require_node install-hook
HOOK="$SCRIPT_DIR/stop-hook.mjs"
ROOT="${PWD}"
ENVNAME=""; SCOPE="project"; ACTION="install"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --env)       [ $# -ge 2 ] || { echo "[install-hook] --env needs a value" >&2; exit 1; }; ENVNAME="$2"; shift 2 ;;
    --shared)    SCOPE="shared"; shift ;;
    --user)      SCOPE="user"; shift ;;
    --uninstall) ACTION="uninstall"; shift ;;
    --print)     ACTION="print"; shift ;;
    -h|--help)   sed -n '2,25p' "$0"; exit 0 ;;
    *) shift ;;
  esac
done

[ -z "$ENVNAME" ] && ENVNAME="$(node "$SCRIPT_DIR/env.mjs" --get environment --root "$ROOT")"
[ "$ENVNAME" = "other" ] && ENVNAME="claude-code"   # unknown agent: the Claude Code format is the historical default

case "$ENVNAME:$SCOPE" in
  claude-code:project) TARGET="$ROOT/.claude/settings.local.json" ;;
  claude-code:shared)  TARGET="$ROOT/.claude/settings.json" ;;
  claude-code:user)    TARGET="$HOME/.claude/settings.json" ;;
  gemini-cli:user)     TARGET="$HOME/.gemini/settings.json" ;;
  gemini-cli:*)        TARGET="$ROOT/.gemini/settings.json" ;;
  antigravity:user)    TARGET="$HOME/.gemini/config/hooks.json" ;;
  antigravity:*)       TARGET="$ROOT/.agents/hooks.json" ;;
  codex:user)          TARGET="${CODEX_HOME:-$HOME/.codex}/hooks.json" ;;
  codex:*)             TARGET="$ROOT/.codex/hooks.json" ;;
  *) echo "[install-hook] no stop hook for environment '$ENVNAME' (claude-code | gemini-cli | antigravity | codex)" >&2; exit 1 ;;
esac

# Prefer a path relative to the project when the skill lives inside it (portable for teammates).
# Antigravity and Codex have no project variable for hook commands: absolute path.
SCRIPT_REF="$HOOK"
case "$HOOK" in
  "$ROOT"/*)
    [ "$ENVNAME" = "claude-code" ] && SCRIPT_REF="\$CLAUDE_PROJECT_DIR/${HOOK#"$ROOT"/}"
    [ "$ENVNAME" = "gemini-cli" ] && SCRIPT_REF="\$GEMINI_PROJECT_DIR/${HOOK#"$ROOT"/}"
    ;;
esac
# Absolute node path: hooks may run with a PATH that lacks nvm/fnm (desktop app, IDE). Falls back
# to `node` on PATH when that path does not exist (e.g. a teammate's machine with --shared).
NODE_BIN="$(command -v node)"
CMD="f=\"$SCRIPT_REF\"; n=\"$NODE_BIN\"; [ -x \"\$n\" ] || n=node; [ -f \"\$f\" ] && \"\$n\" \"\$f\" --env $ENVNAME || true # smart-long-run"

# Claude Code, Codex and Antigravity also get a PreToolUse guard (edit-guard.mjs): the main session does not
# write the files of parallel steps. Gemini CLI is left out — its subagents' tool calls look like the main session's.
GUARD_CMD="${CMD//stop-hook.mjs/edit-guard.mjs}"
# …and a PreToolUse on the subagent tool (spawn-hook.mjs): every spawn is logged with its class and model, and a
# spawn on a stronger model than models.<class> is refused (Claude Code) — the agent stops logging them mid-run.
SPAWN_CMD="${CMD//stop-hook.mjs/spawn-hook.mjs}"
# …and (Claude Code) a UserPromptSubmit hook (prompt-hook.mjs): a message that arrives after the run ended — in the
# same session or a new one after /clear — is told which run it was and how to reopen it as a follow-up.
PROMPT_CMD="${CMD//stop-hook.mjs/prompt-hook.mjs}"
# …and (Claude Code, Codex) a PostToolUse hook (inbox-hook.mjs): the notes the user writes in the dashboard reach the
# main session at its next tool call, without interrupting it.
INBOX_CMD="${CMD//stop-hook.mjs/inbox-hook.mjs}"

# …and (Claude Code) a SessionStart hook after a compaction (resume-hook.mjs): where the run stands.
RESUME_CMD="${CMD//stop-hook.mjs/resume-hook.mjs}"

node - "$TARGET" "$ACTION" "$CMD" "$ENVNAME" "$GUARD_CMD" "$SPAWN_CMD" "$PROMPT_CMD" "$INBOX_CMD" "$RESUME_CMD" <<'JS'
const fs = require("fs");
const path = require("path");
const [target, action, cmd, env, guardCmd, spawnCmd, promptCmd, inboxCmd, resumeCmd] = process.argv.slice(2);
const MARK = "smart-long-run";
// the three agents register hooks differently; `ours` recognises what this script wrote
const shape = {
  "claude-code": { event: "Stop", entry: { hooks: [{ type: "command", command: cmd }] } },
  "gemini-cli": { event: "AfterAgent", entry: { hooks: [{ name: MARK, type: "command", command: cmd, timeout: 60000 }] } }, // ms
  codex: { event: "Stop", entry: { hooks: [{ type: "command", command: cmd, timeout: 60 }] } }, // seconds
}[env];
const antigravity = { // seconds; one named hook per key
  Stop: [{ type: "command", command: cmd, timeout: 60 }],
  PreToolUse: [{ matcher: "write_file|edit_file|multi_edit_file|write_to_file|replace_file_content|multi_replace_file_content|run_command",
    hooks: [{ type: "command", command: guardCmd, timeout: 20 }] }],
};

const extra = {
  "claude-code": [{ event: "PreToolUse", entry: { matcher: "Write|Edit|MultiEdit|NotebookEdit|Bash", hooks: [{ type: "command", command: guardCmd }] } },
    { event: "PreToolUse", entry: { matcher: "Agent|Task", hooks: [{ type: "command", command: spawnCmd }] } },
    { event: "UserPromptSubmit", entry: { hooks: [{ type: "command", command: promptCmd }] } },
    { event: "PostToolUse", entry: { matcher: "*", hooks: [{ type: "command", command: inboxCmd }] } },
    { event: "SessionStart", entry: { matcher: "compact", hooks: [{ type: "command", command: resumeCmd }] } }],
  codex: [{ event: "PreToolUse", entry: { matcher: "apply_patch|Edit|Write|Bash|shell|local_shell|exec_command|unified_exec", hooks: [{ type: "command", command: guardCmd, timeout: 20 }] } },
    { event: "PreToolUse", entry: { matcher: "spawn_agent", hooks: [{ type: "command", command: spawnCmd, timeout: 20 }] } },
    { event: "PostToolUse", entry: { matcher: "*", hooks: [{ type: "command", command: inboxCmd, timeout: 20 }] } }],
}[env] || [];
if (action === "print") {
  const hooks = {};
  for (const s of shape ? [shape, ...extra] : []) (hooks[s.event] ??= []).push(s.entry);
  console.log(JSON.stringify(shape ? { hooks } : { [MARK]: antigravity }, null, 2));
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
let removed = 0;
if (shape) {
  data.hooks ??= {};
  const ours = (g) => (g.hooks || []).some((h) => String(h.command || "").includes(MARK));
  // drop every hook of ours first, then add them back: two of them may share an event (PreToolUse)
  for (const ev of new Set([shape, ...extra].map((s) => s.event))) {
    const list = data.hooks[ev] ?? [];
    const kept = list.filter((g) => !ours(g));
    if (ev === shape.event) removed = list.length - kept.length;
    data.hooks[ev] = kept;
  }
  if (action === "install") for (const s of [shape, ...extra]) data.hooks[s.event].push(s.entry);
  for (const ev of Object.keys(data.hooks)) if (!data.hooks[ev].length) delete data.hooks[ev];
  if (!Object.keys(data.hooks).length) delete data.hooks;
} else {
  removed = MARK in data ? 1 : 0;
  if (action === "install") data[MARK] = antigravity;
  else delete data[MARK];
}
if (action === "uninstall") console.log(`[install-hook] Removed ${removed} smart-long-run hook(s) from ${target}`);
else console.log(`[install-hook] ${removed ? "Updated" : "Installed"} ${shape ? [...new Set([shape, ...extra].map((s) => s.event))].join(" + ") : Object.keys(antigravity).join(" + ")} hook (${env}) in ${target}`);
if (action === "uninstall" && !fs.existsSync(target)) process.exit(0);
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.writeFileSync(target, JSON.stringify(data, null, 2) + "\n", "utf8");
JS
if [ "$ACTION" = "install" ]; then
  case "$ENVNAME" in
    claude-code) echo "[install-hook] Restart Claude Code (or run /hooks) for it to take effect." ;;
    codex)       echo "[install-hook] Start a new Codex session for it to take effect. Project hooks load only in a trusted project;" \
                      "if Codex asks to review the new hook (/hooks), approve it. Codex older than the stable hooks needs" \
                      "'[features] codex_hooks = true' in ~/.codex/config.toml." ;;
    *)           echo "[install-hook] Start a new $ENVNAME session for it to take effect." ;;
  esac
fi
exit 0
