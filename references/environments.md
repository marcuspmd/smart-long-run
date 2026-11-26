# Environments: keeping the run going

The flow (contract → plan → execution → verification → rework → report) is the same everywhere. This file covers what differs per agent: how the session is kept on the run, how sessions are told apart, where time and tokens are read from, and how subagents and questions work.

`node {baseDir}/scripts/env.mjs` prints all of it for the agent running right now — environment, goal mode, `/grill-me`, subagent and question tools, continuity (is the stop hook installed?), usage source, default budget, the model to pass per task class, and warnings (e.g. `models.*` from another agent).

| | Claude Code | Gemini CLI | Antigravity (`agy`, app, IDE) | Other agents |
|---|---|---|---|---|
| Detected by | `CLAUDECODE`, `CLAUDE_CODE_SESSION_ID` | `GEMINI_CLI=1` when the CLI exports it; otherwise set `environment: gemini-cli` (init does) | `ANTIGRAVITY_CONVERSATION_ID` | — (set `environment:` or `LONGRUN_ENV`) |
| Stop hook event | `Stop` | `AfterAgent` | `Stop` | none |
| Hook file (project · `--user`) | `.claude/settings.local.json` · `~/.claude/settings.json` | `.gemini/settings.json` · `~/.gemini/settings.json` | `.agents/hooks.json` · `~/.gemini/config/hooks.json` | — |
| Session id in the agent's shell | `CLAUDE_CODE_SESSION_ID` | none (only hooks get `GEMINI_SESSION_ID`) → the attach line | `ANTIGRAVITY_CONVERSATION_ID` | attach line |
| Time and tokens from | `~/.claude/projects/<slug>/<session>.jsonl` + `subagents/` | `~/.gemini/tmp/<project>/chats/session-*.jsonl` + `<session>/` | `~/.gemini/antigravity*/brain/<conversation>/.system_generated/logs/transcript.jsonl` + `subagents/` | wall clock only |
| Slash commands | `/long-run`, `/grill-me`, `/smart-long-run …` | `/long-run`, `/grill-me` | plain words | plain words |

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

## The stop hook (Claude Code, Gemini CLI, Antigravity)

Optional, recommended for unattended or multi-hour runs. One script, `scripts/stop-hook.mjs`, answers each agent in its own protocol:

| Agent | "keep going" | "you may stop" |
|---|---|---|
| Claude Code `Stop` | `{"decision":"block","reason":…}` | no output |
| Gemini CLI `AfterAgent` | `{"decision":"deny","reason":…}` (the reason becomes the next prompt) | `{}` |
| Antigravity `Stop` | `{"decision":"continue","reason":…}` | `{}` |

What it decides, for the session that owns the run:

- **lets it stop** on `PARTIAL`, `BLOCKED`, `PAUSED`, `WAITING_USER`, on a clean `DONE`, and when there are no criteria yet;
- **`DONE` with open criteria or blocking integrity findings** → keeps going (at most twice), saying what is missing: fix it, or set the honest status;
- **budget exceeded** → keeps going (at most twice) with the instruction to pause the run (`status: PAUSED`, report with usage); at `WARN` it adds the wrap-up instruction to its usual message;
- **open criteria** → keeps going: re-read `STATE.md`, continue from "Next step";
- **every criterion `[x]` but still `IN_PROGRESS`** → keeps going (at most twice): `verify.mjs`, `guard.mjs check`, `REPORT.md`, final status.

**Loop guards.** It gives up after `limits.max_hook_continues` forced continuations without progress (default 30; the counter resets when status or phase changes, more criteria pass or more `PLAN.md` tasks are ticked) and after `limits.max_hook_continues_total` in all (default 200). Env: `LONGRUN_MAX_CONTINUES`, `LONGRUN_MAX_CONTINUES_TOTAL` (0 = never force). In Antigravity it never prolongs a cancelled or errored turn, a platform limit, or a turn with background work still running. Claude Code itself ends the turn after 8 consecutive hook continuations with no tool call in between.

```bash
bash {baseDir}/scripts/install-hook.sh                      # the agent env.mjs detects, this project
bash {baseDir}/scripts/install-hook.sh --env gemini-cli     # or claude-code | antigravity
bash {baseDir}/scripts/install-hook.sh --shared             # Claude Code: the versioned .claude/settings.json
bash {baseDir}/scripts/install-hook.sh --user               # every project
bash {baseDir}/scripts/install-hook.sh --uninstall [--env …] [--user]
```

It merges into the existing file, replaces an older smart-long-run entry (including the pre-1.3 `status.mjs --hook`) and never touches other hooks. Without a run owned by the stopping session it does nothing, so it is safe to leave on. Ask the user before installing — it is their agent's configuration.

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

- Antigravity transcripts written by older versions, and by the IDE as of late 2026, have the steps but no token fields: the run is then **time only** and tokens are reported as `n/a`, never as zero.
- No attached session, or no transcript found (Claude app, other agents): wall clock since `started`, tokens `n/a`. A token limit cannot be enforced there — say so at the gate and rely on the time limit.
- `node {baseDir}/scripts/usage.mjs --doctor` shows the sessions, the files read, lines parsed and skipped, and model calls without token counts. Run it whenever a number looks wrong.

These formats are the agents' own and can change with a release. The readers skip what they cannot parse and report it; the tests in `tests/providers.test.mjs` pin the shapes they were checked against.

**How each was checked (1.3, November 2026).** Claude Code 2.1.332 and Antigravity `agy` 1.5.16: live headless sessions with the stop hook installed — the hook held the owning session until the run closed, and the token totals equalled the agent's own usage report. Gemini CLI 0.71.1: against the session-recording and hook code of the released package and with fixtures in its format; **not run live** (it needs an interactive login) — treat the first real run there as the test, and run `usage.mjs --doctor` on it.

---

## Per agent

### Claude Code
- Subagents: the Agent tool with `model` from `models.*` (`haiku | sonnet | opus | fable`; `inherit` = omit it). They run in the background; count them until each completion notification and keep to `resources.mjs`'s `parallel: N`.
- Questions: `AskUserQuestion` (≤ 4 per call, recommended option first).
- For unattended runs the user may choose a broader permission mode; never change it yourself.

### Gemini CLI
- Subagents: the CLI's delegation tool when present, with the model from `models.*` (`flash-lite | flash | pro`); otherwise work in the main session and use the adversarial self-check.
- Questions: a structured question tool when present, else numbered options in the chat.
- Hook output must be JSON only — the installed command prints nothing else.

### Antigravity
- Subagents: `invoke_subagent(TypeName="self" | "research", Role="<2–5 words>", Model=…, Prompt="<self-contained task with paths and acceptance criteria>")`. `"self"` has full file and shell access (implementation, verification); `"research"` is read-only. `Model` from `models.*` with `-` → `_` (`flash-lite` → `"flash_lite"`, `"inherit"` stays). They run in the background and wake the main agent when done — do not poll.
- Questions: `ask_question` (≤ 4 per call, recommended option prefixed with `(Recommended)`).
- `/compact` summarizes the session; the state files are what carries the run across it.

### Claude app (cloud / desktop), Codex, others
- No stop hook and no transcript: the discipline of not stopping before done comes from the flow itself, and usage is wall clock only.
- Claude app: mirror the milestones in the task list; `SendUserMessage` for what the user must read when not watching (gate, irreversible decision, report); if the task outlives the session and the user agreed at the gate, schedule a continuation that starts with "read `.longrun/…/STATE.md` and continue with the smart-long-run skill".
- No subagents: the adversarial self-check in `references/verifier.md`. Without model choice, log `model: n/a` on spawns.

**Models:** init writes `inherit` for unknown agents. In Antigravity and Gemini CLI the defaults are Gemini aliases — `flash-lite` (explore, mechanical), `flash` (implement), `pro` (complex, verifier). Aliases follow the latest release; pin a full model id only if you need a fixed version.
