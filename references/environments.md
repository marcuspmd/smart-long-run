# Environments: keeping the run going

The flow (contract → plan → execution → verification → rework → report) is the same everywhere. This file only covers the continuity mechanics of each environment.

---

## Claude Code (terminal)

### Stop hook (optional, recommended for multi-hour runs)

A `Stop` hook runs every time Claude is about to end its turn. `scripts/status.py --hook` reads the state folder and:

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

- **Tokens and time** come from the transcripts in `~/.claude/projects/<slug>/` (or `$CLAUDE_CONFIG_DIR`); `usage.py` finds the current session through `CLAUDE_CODE_SESSION_ID`.
- **Parallelism:** subagents run in the background; count them until each completion notification and keep to `resources.py`'s `parallel: N`.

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
- **Usage**: no transcripts here, so `usage.py` reports wall-clock time only and a token budget cannot be enforced — say so at the gate and offer a time limit instead. Without model choice, log `model: n/a` on spawns.
- There is no Stop hook here — the discipline of not stopping before done comes from the flow itself: the final report is only written with a definite status.

---

## Google Antigravity & Gemini CLI

### Slash commands: `/goal` and `/grill-me`

- **`/goal <task>`**: Recommend or use when the user asks to run an autonomous, long-running or overnight task ("toca sozinho", "roda até o fim"). It signals the agent to be relentless and thorough, running to completion without prematurely stopping until the goal is fully achieved.
- **`/grill-me [task]`**: Recommend or trigger during Phase 1 (Contract & Gate) when the task has complex design decisions, architectural tradeoffs, or ambiguous edge cases. It turns the gate into an interactive interview that grills the requirements, tests edge cases, and solidifies `SPEC.md` and `DONE.md` before coding starts.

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
- **Concurrency**: Check `python3 {baseDir}/scripts/resources.py` before batch launches to obey `limits.max_parallel_agents`.
- **Logging**: Log every spawn in `LOG.md`:
  `## 2026-11-26 10:15 — spawn (explore → flash-lite): map module dependencies`
- **Verifier**: In Phase 4, spawn the independent verifier with `invoke_subagent(TypeName="self", Role="Independent Verifier", Model="pro", Prompt=...)`.

### Interactive gate (`ask_question`)

- Use `ask_question` at Phase 1 gate for structured multiple-choice decisions (up to 4 per call, recommended answer prefixed with `(Recommended)`).

### State and continuity

- All progress is anchored in `.longrun/STATE.md`. If the context window fills up, `/compact` summarizes the session while leaving the file state intact for seamless continuation.

---

## Other agents (Codex, Copilot)

The skill is plain Markdown + bash/python scripts. Agents that support `SKILL.md` can run it as is; the Stop hook and token accounting are Claude Code–specific, but `scripts/status.py`, `usage.py` (time only) and `resources.py` work anywhere.

**Gemini CLI models:** the default `models.*` are Gemini CLI aliases — `flash-lite` (explore, mechanical), `flash` (implement), `pro` (complex, verifier). Aliases follow the latest release; pin a full ID (e.g. `gemini-3.8-flash`) only if you need a fixed version.
