# State

run: run-findings-dec
phase: report
status: DONE
mode: lean                # lean | full
verification_round: 6
max_rounds: 5
gate: approved            # pending | approved | assumed (user absent) — approved/assumed seals the contract (guard.mjs)
started: 2026-12-03 19:06
budget_time: 4h         # active time limit ("90m", "3h") | none (explicit choice) — confirmed at the gate
budget_tokens: 10M       # token limit ("500k", "5M") | none — uncached input + output + cache writes
budget_since:             # set when a PAUSED run is resumed with a new budget (empty = started)
stop_reason: none         # none | time_limit | token_limit
updated: 2026-12-03 20:02

## In progress
35/35 (100%)
- nenhum passo em andamento

## Next step
- nenhum: run concluída (DONE) — veja REPORT.md
