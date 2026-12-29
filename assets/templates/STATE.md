# State

run: {{SLUG}}
phase: contract           # contract | gate | plan | execution | verification | rework | report (informative; skip what does not apply)
status: IN_PROGRESS       # IN_PROGRESS | WAITING_USER | DONE | PARTIAL | BLOCKED | PAUSED (budget reached, resumable)
mode: {{MODE}}                # lean | full
verification_round: 0
max_rounds: {{MAX_ROUNDS}}
gate: pending             # pending | approved | assumed (user absent) — approved/assumed seals the contract (guard.mjs)
started: {{DATE}}
budget_time: {{BUDGET_TIME}}         # active time limit ("90m", "3h") | none (explicit choice) — confirmed at the gate
budget_tokens: {{BUDGET_TOKENS}}       # token limit ("500k", "5M") | none — uncached input + output + cache writes
budget_since:             # set when a PAUSED run is resumed with a new budget (empty = started)
stop_reason: none         # none | time_limit | token_limit | user | done_refused | no_progress | hook_limit | waiting_user_decision
updated: {{DATE}}

## In progress
<the step being executed right now — write it BEFORE starting>

## Next step
<what to do next, concrete enough for another agent to continue>
