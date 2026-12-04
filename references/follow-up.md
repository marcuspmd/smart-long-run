# Follow-up after a final status

A run that ended `DONE`, `PARTIAL` or `BLOCKED` is not closed to more work. The user often comes back with
"now check it against the plans too", "make the evidence more visible", "run every test again". That
is more work on the same delivery. Do it **inside the run**, or the report keeps describing a state that
is no longer true.

The gia run (`billing-e2e-real`) ended `PARTIAL` because of one criterion (D13, `make test`). The user cleared the
session and, in a new one, asked to "run every test, change .env if needed, and check it against the plans".
That session fixed D13's cause, fixed a bug in `src/`, changed `.env` and wrote docs. It never attached to the
run, so nothing reached `LOG.md`, the verification or `REPORT.md`, and the run still says `PARTIAL`.

## When it applies

- The message asks for more work on what the run delivered: more tests or checks, a fix, docs, evidence,
  a requirement the run missed, a re-run against other material.
- The same session after the final status, or a new session (after `/clear`, the next day) in the same
  project. In Claude Code, `prompt-hook.mjs` (`UserPromptSubmit`, installed by `install-hook.sh`) names the
  run when either happens. Elsewhere, look at `node {baseDir}/scripts/status.mjs --all` when a message in a
  project with `.longrun/` sounds like a continuation.
- **Not** for an unrelated task (that is a new run: `new-run.sh`), or a question about the run
  ("what did it do?", "how much did it cost?"). Answer those from the run's files without reopening it.

The round limit (`max_rounds`) counts regular rounds since the last `follow-up N — reopened` LOG entry, so a follow-up gets its own rounds; the run total is shown beside it (`status.mjs`, `summary.mjs` and the `verification.mjs record` output; the report does not print it).

## Protocol

1. **Attach.** `node {baseDir}/scripts/session.mjs attach <state_dir>` (a new session is not attached).
   Read `STATE.md`, `DONE.md`, the tail of `LOG.md` and `REPORT.md`.
2. **Request.** Append the message **verbatim** to `REQUEST.md` under `## Addendum <date> — follow-up <n>`.
   Never edit above the first `## Addendum`: the gate sealed it.
3. **Is it clear?** Use the same check as phase 1 (*Vague request*, `references/grill-me.md`). A short follow-up
   that leans on the earlier contract ("check it against the plans too") is usually clear. One that opens
   new ground ("and everything else") gets the same decomposition and question as a new request.
4. **Contract.** Add requirements to `SPEC.md` and criteria to `DONE.md` (new ids, `(provisional)` unless the
   user confirms them). Existing approved criteria stay as they are. When the follow-up's own verification or review finds problems, only blocking/high findings (or an unmet requirement) become new criteria; the rest go to SPEC.md "Out-of-scope ideas". A criterion left `[?]` or `[!]` that the
   follow-up addresses is re-verified, never rewritten.
5. **Reopen.** In `STATE.md` set `status: IN_PROGRESS`, `phase: execution`, `stop_reason: none`, and write
   'Next step'. Log it: `log.mjs <state_dir> "follow-up <n> — reopened: <one line>"`. The stop hook now
   holds the session until the run ends again. The budget was used up? Confirm a new one first, as when you
   resume a `PAUSED` run.
6. **Work, verify, report.** Phases 2 to 6 as usual, scaled to the follow-up. Plan the new criteria only.
   `verify.mjs` re-runs every command criterion, since the new work may break old ones. The independent verifier
   judges the new and the changed criteria (`verification.mjs scope`). Regenerate `REPORT.md` with `report.mjs`
   and say in its summary what the follow-up changed: `PARTIAL → DONE`, a new criterion, a fixed bug. The criteria a follow-up adds are listed together after the gate in the report (not as no-gate assumptions), and the docs-only rule of `references/verifier.md` applies to follow-ups too.

## What not to do

- Do the work in a session that is not attached, then mention it in the chat only. The run's files are what
  the next session, the dashboard and the user read.
- Write the follow-up into `LOG.md` as one line ("follow-up: evidence made more visible") with no criterion
  and no verification. That is a claim, not evidence.
- Reopen a run for a question about it, or for an unrelated task.
