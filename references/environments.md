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

When the skill is installed inside the project (`.claude/skills/smart-long-run`), the hook uses `$CLAUDE_PROJECT_DIR/...` so it works for teammates; otherwise it uses the absolute path. Without a state folder the hook does nothing, so it is safe to leave on.

Ask the user (at init or the gate) before installing — it is their environment's configuration.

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
- There is no Stop hook here — the discipline of not stopping before done comes from the flow itself: the final report is only written with a definite status.

---

## Other agents (Codex, Gemini CLI, Copilot)

The skill is plain Markdown + bash/python scripts. Agents that support `SKILL.md` can run it as is; the Stop hook is Claude Code–specific, but `scripts/status.py` works anywhere to print where the run stands.
