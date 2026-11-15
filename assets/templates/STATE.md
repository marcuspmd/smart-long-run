# State

run: {{SLUG}}
phase: contract           # contract | gate | plan | execution | verification | rework | report (informative; skip what does not apply)
status: IN_PROGRESS       # IN_PROGRESS | WAITING_USER | DONE | PARTIAL | BLOCKED
mode: {{MODE}}                # lean | full
verification_round: 0
max_rounds: {{MAX_ROUNDS}}
gate: pending             # pending | approved | assumed (user absent)
updated: {{DATE}}

## In progress
<the step being executed right now — write it BEFORE starting>

## Next step
<what to do next, concrete enough for another agent to continue>
