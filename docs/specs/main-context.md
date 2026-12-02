# Spec — keeping the main session's context small

Status: implemented (2026-12-02)

## Why

In past runs the main session's context filled with work it did itself, and it was compacted in the middle of at
least four runs. `plan.mjs start` already warned past `limits.handoff_context` and SKILL.md already asked for
`quiet.mjs`; both were text and mostly ignored. These three make them mechanical.

## 1. Sequential steps go to a subagent past the limit

Past `limits.handoff_context` (150k; `none` = off), measured from the transcripts:

- `plan.mjs start T<n>` of a step that runs alone is handed to a subagent (`by: subagent`, brief printed),
  whatever PLAN.md says.
- `--by main` is refused (exit 3) without `--deviation "why"`. Any reason is accepted here (a quick edit is a
  fair one) and logged as `context handoff skipped`. Parallel steps keep their stricter rule.
- `plan.mjs done` refuses a handed-off step with no subagent behind it in the transcripts.
- Below the limit, or when the context cannot be measured, nothing changes.

## 2. Long output goes through quiet.mjs

`edit-guard.mjs` (PreToolUse) denies the main session of a run IN_PROGRESS a test/build/lint command whose
output would land in its context, and names the `quiet.mjs` line to use. Let through: subagents, commands already
under `quiet.mjs`, output redirected to a file or cut by `tail`/`head`/`grep`/`rg`/`wc`, `--version`/`--help`.
Best effort: a command it does not recognise passes. Off with `limits.quiet_commands: false`.
Claude Code, Codex, Antigravity (where edit-guard is installed).

## 3. After a compaction

`resume-hook.mjs` (SessionStart, matcher `compact`; Claude Code only) adds to the new context: the run's folder,
progress, "In progress", "Next step", open criteria, and the order to re-read the state files. Existing installs
need `install-hook.sh` again; `env.mjs` warns until then.
