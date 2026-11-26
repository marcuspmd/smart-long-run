# Environments: keeping the run going

The flow (contract → plan → execution → verification → rework → report) is the same everywhere. This file only covers the continuity mechanics of each environment.

`node {baseDir}/scripts/env.mjs` prints them for the agent running right now: environment (from `$LONGRUN_ENV`, config `environment`, or detection — `CLAUDECODE` → Claude Code, `GEMINI_CLI=1` → Gemini CLI; Antigravity is never guessed, because an installed Antigravity CLI exports `ANTIGRAVITY_*` even inside other agents), where `/goal` and `/grill-me` come from, the subagent and question tools, the model value to pass, and warnings (e.g. `models.*` from another environment).

## `/goal` and `/grill-me` everywhere

| Environment | `/goal` | `/grill-me` |
|---|---|---|
| Antigravity | native command | native command |
| Claude Code | skill protocol `references/goal.md` + Stop hook; `install-commands.sh` → `.claude/commands/goal.md` | skill protocol `references/grill-me.md`; `install-commands.sh` → `.claude/commands/grill-me.md` |
| Gemini CLI | skill protocol; `install-commands.sh` → `.gemini/commands/goal.toml` | skill protocol; `install-commands.sh` → `.gemini/commands/grill-me.toml` |
| Claude app, Codex, others | skill protocol (ask in plain words: "goal: …") | skill protocol ("grill me on …") |

The installed commands are thin — they load the skill and point at the protocol — so their behaviour is the same as asking in plain words. `install-commands.sh` never overwrites a command file it did not write (e.g. a `/goal` you already have); `--user` installs for every project, `--uninstall` removes them. Force a choice with `adapters.goal` / `adapters.grill_me: native | skill`.

---

## Claude Code (terminal)

### Stop hook (optional, recommended for multi-hour runs)

A `Stop` hook runs every time Claude is about to end its turn. `scripts/status.mjs --hook` reads the state folder and:

- **blocks the stop** (returns `{"decision": "block", "reason": ...}`) when status is `IN_PROGRESS` and there are `[ ]` or `[!]` criteria — the reason tells Claude what is open and to re-read `STATE.md`;
- **lets it stop** when status is `DONE`, `PARTIAL`, `BLOCKED` or `WAITING_USER`, when there is no state folder, when every criterion is already `[x]`, or when the forced-continuation limit is reached.

**Infinite-loop guard:** it counts forced continuations in `.longrun/.hook_count` and stops blocking after `limits.max_hook_continues` (default 30; env `LONGRUN_MAX_CONTINUES`). The counter resets whenever status or phase changes, more criteria pass, or more `PLAN.md` tasks are ticked — so it only gives up when Claude is being pushed without making progress.

Install it with the script (it merges into existing settings and never duplicates):

```bash
bash {baseDir}/scripts/install-hook.sh            # this project, personal (.claude/settings.local.json)
bash {baseDir}/scripts/install-hook.sh --shared   # this project, versioned (.claude/settings.json)
bash {baseDir}/scripts/install-hook.sh --user     # every project (~/.claude/settings.json)
bash {baseDir}/scripts/install-hook.sh --uninstall
```

**Budget:** at every turn end the hook also runs a usage checkpoint (it registers the session from its payload). Over budget and still `IN_PROGRESS`, it blocks at most twice with the instruction to pause the run (`status: PAUSED`, report with usage), then lets Claude stop. At `WARN` it adds the wrap-up instruction to its usual message. `PAUSED` is in the "let it stop" list.

When the skill is installed inside the project (`.claude/skills/smart-long-run`), the hook uses `$CLAUDE_PROJECT_DIR/...` so it works for teammates; otherwise it uses the absolute path. Without a state folder the hook does nothing, so it is safe to leave on.

Ask the user (at init or the gate) before installing — it is their environment's configuration.

### Usage, models and load

- **Tokens and time** come from the transcripts in `~/.claude/projects/<slug>/` (or `$CLAUDE_CONFIG_DIR`); `usage.mjs` finds the current session through `CLAUDE_CODE_SESSION_ID`.
- **Parallelism:** subagents run in the background; count them until each completion notification and keep to `resources.mjs`'s `parallel: N`.

### Other tips

- Subagents for the independent verifier and for broad exploration; keep only conclusions in the main context.
- Commit per milestone (`git.commit_per_milestone: true`, with permission) = restore points for rework.
- For unattended runs the user may choose a broader permission mode; never change it yourself.

---

## Claude app (cloud / desktop)

- **Task list** (`TaskCreate`/`TaskUpdate`): mirror the `PLAN.md` milestones; it is the user's window into progress. No task list (e.g. running as a subagent) → `STATE.md` is enough.
- **`SendUserMessage`**: for what the user must read even when not watching — the gate, an irreversible decision, the final report.
- **Files**: the state folder lives in the workspace or in a connected folder on the user's computer, wherever the task is. Deliver results with `SendUserFile` or by writing into the connected folder.
- **Sessions that run out**: background processes die a few minutes after a reply ends, so do not count on them. If the task does not fit in one go, stop at a clean point (`STATE.md` updated) and, if the user agreed at the gate, schedule the continuation (`send_later` to come back to this conversation, or a scheduled task that starts with "read `.longrun/STATE.md` and continue with the smart-long-run skill").
- **No subagents**: do the adversarial self-check described in `references/verifier.md`.
- **Usage**: no transcripts here, so `usage.mjs` reports wall-clock time only and a token budget cannot be enforced — say so at the gate and offer a time limit instead. Without model choice, log `model: n/a` on spawns.
- There is no Stop hook here — the discipline of not stopping before done comes from the flow itself: the final report is only written with a definite status.

---

## Google Antigravity

Set `environment: antigravity` at init (or `LONGRUN_ENV=antigravity`) — it is not detected automatically.

### Slash commands: `/goal` and `/grill-me` (native)

- **`/goal <task>`**: use it when the user asks to run an autonomous, long-running or overnight task ("toca sozinho", "roda até o fim"); inside it, follow `references/goal.md` (gate, never stop while IN_PROGRESS, report).
- **`/grill-me [task]`**: use it in phase 1 when the task has design decisions, tradeoffs or ambiguous edge cases; afterwards do the distill / gate / post hook steps of `references/grill-me.md`.

### Spawning subagents (`invoke_subagent`)

Antigravity natively manages subagents via the `invoke_subagent` tool:

- **Parameters**:
  - `TypeName`: `"self"` (inherits parent configuration, full file/shell access — used for implementation and verification) or `"research"` (read-only search and codebase inspection).
  - `Role`: 2–5 word description (e.g. `'Codebase Explorer'`, `'Feature Implementer'`, `'Independent Verifier'`).
  - `Model`: Map from `models.*`:
    - `models.explore: "flash-lite"` → `Model: "flash_lite"`
    - `models.mechanical: "flash-lite"` → `Model: "flash_lite"`
    - `models.implement: "flash"` → `Model: "flash"`
    - `models.complex: "pro"` → `Model: "pro"`
    - `models.verifier: "pro"` → `Model: "pro"`
    - `"inherit"` → `Model: "inherit"`
  - `Prompt`: Comprehensive, self-contained task instructions with explicit file paths and acceptance criteria.
- **Reactive wakeup**: Subagents run asynchronously in the background. Do **not** poll in a loop; the system automatically wakes the main agent when a subagent finishes or sends a message.
- **Concurrency**: Check `node {baseDir}/scripts/resources.mjs` before batch launches to obey `limits.max_parallel_agents`.
- **Logging**: Log every spawn in `LOG.md`:
  `## 2026-11-26 10:15 — spawn (explore → flash-lite): map module dependencies`
- **Verifier**: In Phase 4, spawn the independent verifier with `invoke_subagent(TypeName="self", Role="Independent Verifier", Model="pro", Prompt=...)`.

### Interactive gate (`ask_question`)

- Use `ask_question` at Phase 1 gate for structured multiple-choice decisions (up to 4 per call, recommended answer prefixed with `(Recommended)`).

### State and continuity

- All progress is anchored in `.longrun/STATE.md`. If the context window fills up, `/compact` summarizes the session while leaving the file state intact for seamless continuation.

---

## Gemini CLI

- `/goal` and `/grill-me`: the skill's protocols (`references/goal.md`, `grill-me.md`); `bash {baseDir}/scripts/install-commands.sh --env gemini-cli` exposes them as custom commands in `.gemini/commands/`.
- Subagents: the CLI's delegation tool when present, with `model` from `models.*` (flash-lite / flash / pro); otherwise work in the main session and use the adversarial self-check for verification.
- No Stop hook: continuity is the goal protocol plus the state files; "continua de onde parou" resumes.

## Other agents (Codex, Copilot)

The skill is plain Markdown + bash and Node.js (18+, no dependencies) scripts. Agents that support `SKILL.md` can run it as is; the Stop hook and token accounting are Claude Code–specific, but `scripts/status.mjs`, `usage.mjs` (time only) and `resources.mjs` work anywhere.

**Models:** init writes `inherit` for unknown agents. In Antigravity and Gemini CLI the defaults are Gemini aliases — `flash-lite` (explore, mechanical), `flash` (implement), `pro` (complex, verifier). Aliases follow the latest release; pin a full ID (e.g. `gemini-3.8-flash`) only if you need a fixed version.
