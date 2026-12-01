# Spec — notes to the agent from the dashboard

Status: implemented (2026-12-01) · Part 1 of 4. The other parts (editing limits, explaining an evidence item, a context panel) each get their own spec.

## Why

After a run starts on its own, the user often remembers something they forgot to say. Until now the only way to tell the agent was to interrupt the session. Now the user writes the note in the dashboard and clicks **Apply**. The agent gets it during the run, and the log and the report keep track of it.

This part is also the base for the other three: this is where the dashboard stops being read-only.

## Rules (decided with the user)

- **A note is extra context, never a contract change.** The agent applies it under the scope rules that already exist. If it is needed and inside SPEC, the agent does it and logs it. If it is only nice to have, it goes to SPEC "Out-of-scope ideas".
- **A note that contradicts an approved criterion or REQUEST.md does not change the contract.** The agent logs it, follows the contract, and the note goes to the report as a follow-up request. Changing the sealed contract from the dashboard would open a loophole and take the skill off its focus.
- **Run waiting for the user (`WAITING_USER`) or paused (`PAUSED`).** The note is accepted and held. It is delivered when the run is `IN_PROGRESS` again. A note never counts as the answer to a question the agent asked: that answer is given in the session.
- **A note belongs to its run, not to a session.** A new run (another slug, even after `/clear`) starts with an empty inbox. A new session gets the old notes only when it attaches to the same run (resume, "continua de onde parou").
- **Finished runs** (`DONE` / `PARTIAL` / `BLOCKED`) take no notes. The card says to ask in the session, so the request becomes a follow-up.

## Delivery: approach C (both paths)

| Path | When | Agents |
|---|---|---|
| `inbox-hook.mjs` (PostToolUse) | next tool call of the main session (seconds) | Claude Code, Codex |
| `stop-hook.mjs` | added to a continuation the hook already decided on | Claude Code, Gemini CLI, Antigravity, Codex |
| `plan.mjs start` / `done` | next step (guaranteed) | all |
| `plan.mjs` briefs (`[note nN]` markers) | every subagent spawned with a brief | all |
| `spawn-hook.mjs` (`updatedInput`) | any other spawn, except the verifier | Claude Code |

Hooks alone would leave Gemini CLI and Antigravity without delivery, and the script path alone would wait a whole step. The user picked both.

## Decisions made while building (Claude's calls)

- **Delivery is tracked per session.** A note is pending for a main session until it was delivered to that session through a hook or `plan.mjs`. A session that attaches to the run later gets every note that was not cancelled, once. When the session is unknown (no id in the shell), only notes that no main session has received are delivered.
- **A note never makes the stop hook continue on its own.** When the hook lets the session stop (loop guards, background subagents, a final status), the note stays pending.
- **The verifier never gets notes.** It judges the contract, and a note is not part of it.
- **A note can be cancelled until a main session receives it.** After that it cannot be taken back.
- **The report** lists every note that was not cancelled: where it went, and the matching `note nN handled: …` entry from `LOG.md` (the framing text tells the agent to write one). A pending note does not block `DONE`.

## Store

`<state>/inbox.jsonl` is append-only and machine-written. The server and the hooks never rewrite it, so they do not race:

```json
{"type":"note","id":"n1","at":"…","text":"…"}
{"type":"cancel","id":"n1","at":"…"}
{"type":"delivered","id":"n1","at":"…","via":"hook|plan|spawn","session":"…"}
```

Notes are limited to 4 000 characters. Empty notes are refused. `scripts/inbox.mjs` owns reading and writing the file. It has a small CLI: `add`, `list`, `cancel`.

## Dashboard writes: protections

- It listens on 127.0.0.1 and checks `Host`, as before.
- `POST /api/inbox` and `POST /api/inbox/cancel` require all of the following:
  - an `Origin` equal to the dashboard's own origin;
  - `x-longrun-token`, a random token generated at start-up and put in the served page;
  - `content-type: application/json`;
  - a body of at most 16 KB.

  Anything else gets 403 (413 or 400 for the body).
- Nothing else in the state folder is written by the server.

## Out of scope here

- A conversation with the agent through the dashboard (the agent does not reply there).
- Delivering to subagents that are already running.
- Editing limits, explaining an evidence item, the context panel: parts 2 to 4.

## Known limits

- In Codex, a spawn's input cannot be changed, so notes reach subagents only through `plan.mjs` briefs.
- In Antigravity and Gemini CLI, there is no fast path: notes arrive at the next step or with a stop-hook continuation.
- Codex PostToolUse delivery follows its hook schema but has not been run live.
- `spawn-hook.mjs` answers `permissionDecision: "allow"` when it adds notes, because Claude Code applies `updatedInput` only with a decision. This skips a permission prompt for that spawn, if one was configured.

## Tests

`tests/inbox.test.mjs` covers the store, per-session delivery, holding notes for waiting and paused runs, the PostToolUse hook, the stop hook, the briefs, `plan.mjs start`/`done`, the spawn hook, the report section and the server's write protections.
