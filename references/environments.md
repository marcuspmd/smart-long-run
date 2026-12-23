# Environments: keeping the run going

The flow (contract → plan → execution → verification → rework → report) is the same everywhere. This file covers what differs per agent: how the session is kept on the run, how sessions are told apart, where time and tokens are read from, and how subagents and questions work.

`node {baseDir}/scripts/env.mjs` prints all of it for the agent running right now — environment, goal mode, `/grill-me`, subagent and question tools, continuity (is the stop hook installed?), usage source, default budget, the model to pass per task class, and warnings (e.g. `models.*` from another agent).

| | Claude Code | Gemini CLI | Antigravity (`agy`, app, IDE) | Codex (CLI, ChatGPT app, IDE) | Other agents |
|---|---|---|---|---|---|
| Detected by | `CLAUDECODE`, `CLAUDE_CODE_SESSION_ID` | `GEMINI_CLI=1` when the CLI exports it; otherwise set `environment: gemini-cli` (init does) | `ANTIGRAVITY_CONVERSATION_ID` | `CODEX_THREAD_ID` | — (set `environment:` or `LONGRUN_ENV`) |
| Stop hook event | `Stop` | `AfterAgent` | `Stop` | `Stop` | none |
| Hook file (project · `--user`) | `.claude/settings.local.json` · `~/.claude/settings.json` | `.gemini/settings.json` · `~/.gemini/settings.json` | `.agents/hooks.json` · `~/.gemini/config/hooks.json` | `.codex/hooks.json` · `$CODEX_HOME/hooks.json` (`~/.codex`) | — |
| Session id in the agent's shell | `CLAUDE_CODE_SESSION_ID` | none (only hooks get `GEMINI_SESSION_ID`) → the attach line | `ANTIGRAVITY_CONVERSATION_ID` | `CODEX_THREAD_ID` | attach line |
| Time and tokens from | `~/.claude/projects/<slug>/<session>.jsonl` + `subagents/` | `~/.gemini/tmp/<project>/chats/session-*.jsonl` + `<session>/` | `~/.gemini/antigravity*/brain/<conversation>/.system_generated/logs/transcript.jsonl` + `subagents/` | `~/.codex/sessions/YYYY/MM/DD/rollout-*-<thread>.jsonl` (+ `archived_sessions/`) + the `spawn_agent` threads | wall clock only |
| Slash commands | `/long-run`, `/grill-me`, `/smart-long-run …` | `/long-run`, `/grill-me` | plain words | `$smart-long-run …` or plain words | plain words |

---

## Whose run is it — sessions

A run belongs to the sessions listed in its `usage.json`. That is what lets several runs, and unrelated work, share one project:

- `new-run.sh` attaches the session that creates the run. A session that **resumes** a run attaches itself: `node {baseDir}/scripts/session.mjs attach <state_dir>`. `usage.mjs --check` also attaches the session that runs it.
- Only attached sessions are held by the stop hook and counted in the usage. A session that is not attached is let go untouched — including when the run was abandoned and nobody owns it any more.
- Without a directory argument, the scripts work on `$LONGRUN_RUN`, then on the run the current session is attached to, then on `.longrun/current`.
- **No session id in the shell** (some agents do not export one): `attach` prints `smart-long-run attach: <slug> <token>` and stores only the token's hash. That line ends up in the transcript of the session that ran the command; the stop hook and `usage.mjs` bind the session whose transcript holds the token. Nothing to do by hand — just do not hide the output of `new-run.sh` / `session.mjs attach`.
- One agent started from another one's shell (both ids present): set `LONGRUN_ENV` to the one running the skill, or `LONGRUN_SESSION=<provider>:<id>`.

`node {baseDir}/scripts/session.mjs show` lists who owns a run; `whoami` says what this shell is.

---

## The stop hook (Claude Code, Gemini CLI, Antigravity, Codex)

Optional, recommended for unattended or multi-hour runs. One script, `scripts/stop-hook.mjs`, answers each agent in its own protocol:

| Agent | "keep going" | "you may stop" |
|---|---|---|
| Claude Code `Stop` | `{"decision":"block","reason":…}` | no output |
| Gemini CLI `AfterAgent` | `{"decision":"deny","reason":…}` (the reason becomes the next prompt) | `{}` |
| Antigravity `Stop` | `{"decision":"continue","reason":…}` | `{}` |
| Codex `Stop` | `{"decision":"block","reason":…}` (the reason becomes the next prompt) | `{}` |

**PreToolUse guard** (`scripts/edit-guard.mjs`, installed with it in Claude Code, Codex and Antigravity): while the run is `IN_PROGRESS`, the main session may not write the files of a step DONE.md lets run in parallel — the denial names the `plan.mjs start` line to run. Details in `references/parallel.md`.

| Agent | tools checked | how a subagent is told apart | "deny" | "let through" |
|---|---|---|---|---|
| Claude Code | `Write` `Edit` `MultiEdit` `NotebookEdit` `Bash` | `agent_id` in the payload | `hookSpecificOutput.permissionDecision: "deny"` | no output |
| Codex | `apply_patch` (`Edit`/`Write`) and the shell tools | `agent_id`, or its own thread id (from the 0.162 hook schemas; not run live) | same as Claude Code | no output |
| Antigravity | `write_file` `edit_file` … `run_command` | its own `conversationId` (checked live, agy 1.5.18) | `{"decision":"deny","reason":…}` | no output — `{}` would deny, `allow` would skip the user's permission prompts |
| Gemini CLI | — not installed: subagent calls look like the main session's | | | |

What it decides, for the session that owns the run:

- **lets it stop** on `PARTIAL`, `BLOCKED`, `PAUSED`, on a clean `DONE`, and when there are no criteria yet; on `WAITING_USER` once no open criterion is left that does not depend (`after:`) on the `[?]` ones — before that it sends the session back twice to finish them;
- **only `[?]` criteria left** → asks twice to close `PARTIAL` with them first in the report, then sets `PARTIAL` (`stop_reason: waiting_user_decision`) itself;
- **`DONE` with open criteria or blocking integrity findings** → keeps going (at most twice), saying what is missing: fix it, or set the honest status; the third time it sets `status: PARTIAL`, `stop_reason: done_refused` itself, logs why and refreshes `REPORT.md` (without the hook, `report.mjs` still reports such a DONE as PARTIAL);
- **budget exceeded** → keeps going (at most twice) with the instruction to pause the run (`status: PAUSED`, report with usage), then sets `PAUSED` itself; at `WARN` it adds the wrap-up instruction to its usual message;
- **open criteria** → keeps going: re-read `STATE.md`, continue from "Next step";
- **lets the turn end, without counting a forced continuation,** while only subagents run and nothing is ready to start, or while a verification round is open with every step done: their completion wakes the agent;
- **every criterion `[x]` but still `IN_PROGRESS`** → keeps going (at most twice): `verify.mjs`, `guard.mjs check`, `REPORT.md`, final status.

**Loop guards.** After `limits.max_hook_continues` forced continuations without progress (default 30; the counter resets when status or phase changes, more criteria pass or more `PLAN.md` tasks are ticked) or `limits.max_hook_continues_total` in all (default 200) it stops forcing work: it asks twice for `status: BLOCKED` with the report, then sets `BLOCKED` (`stop_reason: no_progress` or `hook_limit`) itself and writes the report from the records — a run never ends silently `IN_PROGRESS`. An exceeded budget is checked first and ends the same way as `PAUSED`. Env: `LONGRUN_MAX_CONTINUES`, `LONGRUN_MAX_CONTINUES_TOTAL` (0 = never force). In Antigravity it never prolongs a cancelled or errored turn, a platform limit, or a turn with background work still running. Claude Code itself ends the turn after 8 consecutive hook continuations with no tool call in between.

```bash
bash {baseDir}/scripts/install-hook.sh                      # the agent env.mjs detects, this project
bash {baseDir}/scripts/install-hook.sh --env gemini-cli     # or claude-code | antigravity | codex
bash {baseDir}/scripts/install-hook.sh --shared             # Claude Code: the versioned .claude/settings.json
bash {baseDir}/scripts/install-hook.sh --user               # every project
bash {baseDir}/scripts/install-hook.sh --uninstall [--env …] [--user]
```

**Main-session context** (`docs/specs/main-context.md`). The PreToolUse guard also denies the main session of a run a test, build or lint command outside `quiet.mjs` (`limits.quiet_commands: false` turns it off). In Claude Code, `resume-hook.mjs` (SessionStart, matcher `compact`) tells the session where its run stands right after a compaction.

**Dashboard notes** (`inbox-hook.mjs`, PostToolUse, Claude Code and Codex). A note the user writes in the dashboard reaches the main session that owns the run at its next tool call, as added context. Subagent tool calls are skipped (`agent_id`, or a thread that is not attached). Without the hook, as in Antigravity and Gemini CLI, a note arrives at the next `plan.mjs start`/`done`, or with a continuation the stop hook sends. Subagents get the notes in the briefs `plan.mjs` prints. In Claude Code, `spawn-hook.mjs` also appends missing notes to any other spawn's prompt through `updatedInput`, but never to the verifier's. Notes are delivered only while the run is `IN_PROGRESS`. A note never changes the contract (`scripts/inbox.mjs`).

Codex loads `.codex/hooks.json` only in a **trusted** project (otherwise use `--user`), and may ask to review a new hook in `/hooks` before it runs — approve it there. Versions before hooks became stable need `[features] codex_hooks = true` in `~/.codex/config.toml`.

`new-run.sh` completes missing companion hooks (PreToolUse guard, spawn hook, prompt and inbox hooks) when the Stop hook is already installed in the same scope; the user scope (`--user`) is never touched by it. It merges into the existing file, replaces an older smart-long-run entry (including the pre-1.3 `status.mjs --hook`) and never touches other hooks. Without a run owned by the stopping session it does nothing, so it is safe to leave on. Ask the user before installing — it is their agent's configuration.

---

## Goal mode and `/grill-me`

Both are the skill's own protocols in every agent (`references/goal.md`, `references/grill-me.md`). `bash {baseDir}/scripts/install-commands.sh` exposes them as `/long-run` and `/grill-me` in Claude Code (`.claude/commands/*.md`) and Gemini CLI (`.gemini/commands/*.toml`); in Claude Code `/smart-long-run goal <task>` works with nothing installed. Elsewhere, plain words: "long run: …", "grill me on …".

The command is not called `/goal` because Claude Code has a built-in `/goal <condition>`: after each turn a small model decides, **from the conversation alone**, whether the condition holds. It cannot open `DONE.md`, run a verify command or see the diff. It is a different tool — fine to combine with a run, never a replacement for one (`references/optional.md`). `install-commands.sh` removes a `goal.md` / `goal.toml` an older version of this skill wrote, and never touches one it did not write.

---

## Usage: time and tokens

`usage.mjs` reads the transcripts of the attached sessions through one reader per agent (`scripts/providers/`), into one metric: **uncached input + output (thinking included) + cache writes**; cache reads are shown apart.

| Agent | What the transcript gives | Mapped to |
|---|---|---|
| Claude Code | `input_tokens`, `output_tokens`, `cache_creation_input_tokens`, `cache_read_input_tokens` per message (deduplicated by message id) | as is |
| Gemini CLI | `tokens.{input, cached, output, thoughts, tool}` per model message; `input` **includes** `cached` | input = input − cached + tool · output = output + thoughts · cache reads = cached |
| Antigravity | `input_tokens` (already uncached), `cache_read_tokens`, `output_tokens` per `PLANNER_RESPONSE` step | as is; subagent conversations are added (the `usage` block of `agy -p` leaves them out) |
| Codex | `token_count` events with the thread's **cumulative** `total_token_usage`: `input_tokens` (**includes** `cached_input_tokens`), `output_tokens` (includes `reasoning_output_tokens`) | per call = the difference from the previous total · input = input − cached · cache reads = cached; `spawn_agent` threads (their `session_meta` names the parent) are added |

- Antigravity transcripts written by older versions, and by the IDE as of late 2026, have the steps but no token fields: the run is then **time only** and tokens are reported as `n/a`, never as zero.
- No attached session, or no transcript found (Claude app, other agents): wall clock since `started`, tokens `n/a`. A token limit cannot be enforced there — say so at the gate and rely on the time limit.
- `node {baseDir}/scripts/usage.mjs --doctor` shows the sessions, the files read, lines parsed and skipped, and model calls without token counts. Run it whenever a number looks wrong.

These formats are the agents' own and can change with a release. The readers skip what they cannot parse and report it; the tests in `tests/providers.test.mjs` pin the shapes they were checked against.

**How each was checked (1.3, November 2026).** Claude Code 2.1.332 and Antigravity `agy` 1.5.16: live headless sessions with the stop hook installed — the hook held the owning session until the run closed, and the token totals equalled the agent's own usage report. Gemini CLI 0.71.1: against the session-recording and hook code of the released package and with fixtures in its format; **not run live** (it needs an interactive login) — treat the first real run there as the test, and run `usage.mjs --doctor` on it. Codex 0.162 (the CLI shipped in the ChatGPT app): against the hook events and payload fields, the `CODEX_THREAD_ID` export and the rollout record types in the released binary, with fixtures in that format; **not run live** (no login on the test machine) — same advice. Rollouts compressed to `.jsonl.zst` (idle threads) are read with Node.js 22.15+, otherwise reported as skipped.

---

## Per agent

### Claude Code
- Subagents: the Agent tool with `model` from `models.*` (`haiku | sonnet | opus | fable`; `inherit` = omit it). They run in the background; count them until each completion notification and keep to `resources.mjs`'s `parallel: N`.
- Questions: `AskUserQuestion` (≤ 4 per call, recommended option first).
- For unattended runs the user may choose a broader permission mode; never change it yourself.

### Gemini CLI
- Subagents: the CLI's delegation tool when present, with the model from `models.*` (`flash-lite | flash | pro`); otherwise work in the main session and use the adversarial self-check (once a subagent shows up in the run's transcripts, the run is held to subagents like the others).
- Questions: a structured question tool when present, else numbered options in the chat.
- Hook output must be JSON only — the installed command prints nothing else.

### Antigravity
- Subagents: `invoke_subagent(TypeName="self" | "research", Role="<2–5 words>", Model=…, Prompt="<self-contained task with paths and acceptance criteria>")`. `"self"` has full file and shell access (implementation, verification); `"research"` is read-only. `Model` from `models.*` with `-` → `_` (`flash-lite` → `"flash_lite"`, `"inherit"` stays). The tier aliases are resolved by Antigravity to its newest generation, not to the session's model: under a "Gemini 3.8 Flash (Medium)" session, `Model="flash"` ran `gemini-4-hydrogen-tiered-high` and `"pro"` ran `gemini-4-hydrogen-tiered-xhigh`. So the defaults are `inherit` for explore, mechanical and implement and `pro` only for complex and verifier; the usage report lists the model each subagent really ran. They run in the background and wake the main agent when done — do not poll.
- Questions: `ask_question` (≤ 4 per call, recommended option prefixed with `(Recommended)`).
- `/compact` summarizes the session; the state files are what carries the run across it.

### Codex
- Subagents: `spawn_agent` (the `multi_agent` feature) with a self-contained task — paths, the criteria to check, what to return. It inherits the session's model; leave `model` out unless `models.*` names one (`env.mjs` prints `(omit model)` for `inherit`). Call `wait_agent` only when the next step is blocked on the result, and `close_agent` when done. Without `multi_agent`: the adversarial self-check in `references/verifier.md`, recorded with `--by self-check --deviation "multi_agent is off in this session"`.
- Questions: `request_user_input` when the session offers it (it returns at once; the answer arrives as the next user message). `codex exec` has no user to ask: treat it as "user not present" (`gate: assumed`).
- The skill: install it where Codex finds skills (`~/.codex/skills/smart-long-run/` or the repo's `.agents/skills/`), then `$smart-long-run …` or plain words.
- Resume a session with `codex resume` (same thread, same rollout) or start a new one and say "continua de onde parou" — a new thread attaches itself with `session.mjs attach`.

### Claude app (cloud / desktop), others
- No stop hook and no transcript: the discipline of not stopping before done comes from the flow itself, and usage is wall clock only. Say so at the gate, with the other two differences: verification is a recorded self-check, and a token limit cannot be enforced.
- Nothing wakes you when a subagent finishes (`env.mjs --get wake`): wait for each result in the same turn.
- Where the working folder does not outlive the conversation, keep `.longrun/` in the project's files or a repository, or tell the user at the gate that "continua de onde parou" in a later conversation will not find the run.
- Claude app: mirror the plan stages in the task list; `SendUserMessage` for what the user must read when not watching (gate, irreversible decision, report); if the task outlives the session and the user agreed at the gate, schedule a continuation that starts with "read `.longrun/…/STATE.md` and continue with the smart-long-run skill".
- No subagents: the adversarial self-check in `references/verifier.md` (where the agent has a spawn tool — Codex without `multi_agent` included — record it with `--deviation "why"`). Without model choice, log `model: n/a` on spawns.

**Models:** init writes `inherit` for unknown agents. In Gemini CLI the defaults are Gemini aliases — `flash-lite` (explore, mechanical), `flash` (implement), `pro` (complex, verifier). In Antigravity they are `inherit` (explore, mechanical, implement) and `pro` (complex, verifier): there the aliases follow the newest release regardless of the session's model, so `flash` can run a stronger model than the session (`env.mjs` warns). Pin a full model id only if you need a fixed version.

---

## MCP server (any agent)

`bash {baseDir}/scripts/install-mcp.sh` registers `scripts/mcp-server.mjs`: `longrun_status`, `longrun_note` and `longrun_gate`, plus the runs as tasks for clients with the tasks extension. When it is installed, `env.mjs` names `longrun_gate` as the question tool: ask the gate with `kind: "contract"` (the summary and every question that changes the work; it adds the approval question and writes `gate: approved` itself) and an irreversible decision with `kind: "decision"`. A `cancel` answer or a result saying the client cannot show forms → ask with your own question tool and call it again with `answers`. It does not replace the hooks. Details: `docs/mcp.md` in the skill's repository.
