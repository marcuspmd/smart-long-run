# Architecture

[← README](../README.md) · [How a run works](how-it-works.md) · [Commands](commands.md) · [Tests and evals](evals.md)

## Pieces

```mermaid
flowchart LR
  user([You]) --> agent[Agent: main session]
  agent -- reads --> skill[SKILL.md + references/]
  agent -- runs --> scripts[scripts/]
  agent -- spawns --> subs[Subagents]
  hooks[Hooks] -- hold, deny, add context --> agent
  scripts <--> state[(.longrun/slug/)]
  hooks <--> state
  transcripts[(Agent transcripts)] --> scripts
  state --> dash[Dashboard]
  transcripts --> dash
  dash -- notes --> state
  mcp[MCP server] <--> state
  client([Any MCP client]) -- status, notes, gate form --> mcp
```

| Piece | Role |
|---|---|
| `SKILL.md` | the protocol the agent follows; kept short |
| `references/` | detail the agent opens only when needed |
| `scripts/` | the mechanics: plan, verify, guard, usage, report. Node.js built-ins and bash, no `npm install` |
| `scripts/providers/` | one transcript reader per agent |
| `scripts/mcp-server.mjs` | runs as MCP tasks, notes, the gate as a form ([MCP server](mcp.md)) |
| `assets/` | state file templates and the dashboard page |
| `.longrun/<slug>/` | the state of a run, in your project |
| `tests/`, `evals/` | script tests, simulated runs, real-agent evals |

## Design rules

- **State lives in files**, not in the conversation. A new session or another agent can continue.
- **What can be checked mechanically is not left to the agent's word:** command criteria, subagents behind each step, who verified, token use.
- **A broken hook never blocks the agent.** Anything unexpected lets the call through.
- **A run belongs to its sessions.** Hooks ignore every other session.
- **Best effort, not a sandbox.** Shortcuts become visible in the report; they are not impossible.

## Hooks

| Script | Event | Does | Agents |
|---|---|---|---|
| `stop-hook.mjs` | end of turn | keeps the session on an unfinished run | Claude Code, Gemini CLI, Antigravity, Codex |
| `edit-guard.mjs` | before a tool call | keeps the main session off parallel steps' files and bare test/build commands | Claude Code, Codex, Antigravity |
| `spawn-hook.mjs` | before a subagent spawn | logs it; refuses a too-strong model | Claude Code, Codex |
| `inbox-hook.mjs` | after a tool call | delivers dashboard notes | Claude Code, Codex |
| `prompt-hook.mjs` | user message | links follow-ups to a finished run; opens the dashboard | Claude Code |
| `resume-hook.mjs` | after a compaction | tells the session where the run stands | Claude Code |

## Design notes

- [Keeping the main session's context small](specs/main-context.md)
- [Dashboard notes](specs/dashboard-notes.md)
- [Fixes from a real run](specs/run-review.md)
