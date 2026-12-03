# MCP server

[← README](../README.md) · [How a run works](how-it-works.md) · [Commands](commands.md) · [Architecture](architecture.md)

`scripts/mcp-server.mjs` puts the runs of a project behind the Model Context Protocol, so any MCP client sees them the same way:

| What | Tool (any client) | Tasks extension (`io.modelcontextprotocol/tasks`) |
|---|---|---|
| Where a run stands | `longrun_status` (`all: true` for every run) | `tasks/get` · `tasks/list` |
| A note to the agent, without interrupting it (same as the dashboard) | `longrun_note` | `tasks/update` with `input.note` |
| The report, once the run ended | — | `tasks/result` |
| Ask the user the gate, or an irreversible decision, as a form | `longrun_gate` | — |

Node.js built-ins only, like the other scripts. It keeps nothing in memory: the state is the run's files, so any instance answers any request.

## Install

```bash
bash .claude/skills/smart-long-run/scripts/install-mcp.sh            # Claude Code → .mcp.json · Gemini CLI → .gemini/settings.json
bash .claude/skills/smart-long-run/scripts/install-mcp.sh --print    # the config for Codex, Antigravity and a user-wide install
bash .claude/skills/smart-long-run/scripts/install-mcp.sh --uninstall
```

Start a new agent session afterwards. Claude Code asks once to trust a server from a project `.mcp.json`. With the server installed, `env.mjs` names `longrun_gate` as the question tool, so the gate goes through it.

The hooks are still needed: an MCP server cannot hold the agent at the end of a turn or deny an edit, and time and tokens still come from the transcripts.

## Runs as tasks

A run is the task `longrun:<slug>`:

| Run status | Task status |
|---|---|
| `IN_PROGRESS` | `working` |
| `WAITING_USER`, `PAUSED` | `input_required` (answer in the session; a paused run needs a new budget) |
| `DONE`, `PARTIAL` | `completed` (`statusMessage` says which) |
| `BLOCKED` | `failed` |

`pollInterval` is 30 s. `tasks/cancel` is refused: a run is stopped from its session, where it pauses with a report. Notes follow the dashboard's rules ([`scripts/inbox.mjs`](../scripts/inbox.mjs)): extra context, never a contract change, and only for a run that is `IN_PROGRESS`, `WAITING_USER` or `PAUSED`.

## The gate as a form

```json
{ "kind": "contract", "summary": "R1 coupons at checkout · D1 `npm test` exits 0 · budget 4h / 10M",
  "questions": [{ "id": "scope", "question": "Coupons stack?", "options": ["No (one per order)", "Yes"] }] }
```

≤ 4 questions, the recommended option first (or `recommended`). A question without options is free text. `kind: "contract"` adds the approval question. An approval writes `gate: approved` to `STATE.md`; a change request leaves the gate open. `kind: "decision"` is for an irreversible step and never touches the gate. Every answer goes to `LOG.md` and `gate.jsonl`, with how it was asked.

How the form reaches the user depends on the client:

| Client | What happens | Recorded as |
|---|---|---|
| 2026-07-28 (stateless) | the tool answers `resultType: "input_required"` with `inputRequests.gate` (an `elicitation/create` form); the client asks and repeats the call with `inputResponses.gate` | `MCP form` |
| 2025-06-18 / 2025-11-25 that declared `elicitation` at `initialize` | the server sends `elicitation/create` itself and waits | `MCP form` |
| no forms | the result lists the questions; the agent asks with its own tool and calls again with `answers` | `relayed by the agent` |

A form that comes back `cancel` is also what a client without a UI sends (`claude -p`). The result then tells the agent to ask in the session, and if nobody answers, to follow the skill: an assumed gate with provisional criteria, or `WAITING_USER` for a decision.

## Protocol versions

It answers both kinds of client:

- **2026-07-28 ("MCP 2.0")**: no handshake. Each request carries `_meta["io.modelcontextprotocol/protocolVersion"]` and `…/clientCapabilities`; `server/discover` returns the versions, capabilities and server info; `input_required` as above.
- **2025-03-26 … 2025-11-25**: `initialize` (it never offers 2026-07-28 there), `notifications/initialized`, `ping`.

**What was checked live:** Claude Code 2.1.334 probing `server/discover`, sending the `_meta` keys above, listing and calling the tools, and repeating a `longrun_gate` call with `inputResponses.gate` (`cancel`, under `claude -p`). An interactive form and the tasks methods were not tried with a real client: the field names of the tasks extension (`taskId`, `statusMessage`, `pollInterval`, `tasks/update` with `input`) come from secondary sources and the 2025-11-25 tasks draft, not from the 2026-07-28 text.

## Test

```bash
node --test tests/mcp_server.test.mjs
```
