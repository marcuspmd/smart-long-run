# State files (`.longrun/`)

`bash {baseDir}/scripts/new-run.sh <slug>` creates these from `assets/templates/`. Write their **content** in the configured `language`; keep the **structure** (keys, markers, headings) exactly as below — `scripts/status.py` and the Stop hook parse it.

| File | Holds | Changes |
|---|---|---|
| `REQUEST.md` | the user's request, **verbatim**, plus attachments/links it refers to | phase 1; never edited — later messages go in `## Addendum <date>` |
| `SPEC.md` | goal, numbered requirements (R1…), out of scope, assumptions, context, environment, out-of-scope ideas | phase 1; afterwards only with user approval (except adding out-of-scope ideas) |
| `DONE.md` | done criteria (D1…), each with *how to verify*, status and attempts | criteria: phase 1 (provisional ones may be corrected, see SKILL.md); status: phases 4–5 |
| `PLAN.md` | milestones and tasks linked to requirements, with checkboxes | phase 2, ticked in phase 3 (skipped in lean mode) |
| `LOG.md` | append-only diary: attempts, failures, root-cause hypotheses, decisions, approach changes | always (append at the end) |
| `STATE.md` | resume pointer: run, phase, status, round, gate, in progress, next step | before and after every significant step |
| `REPORT.md` | final report | phase 6 |

Finished runs are moved to `.longrun/archive/<timestamp>-<slug>/` by the next `new-run.sh` (when `state.archive: true`).

---

## STATE.md

```markdown
# State

run: consignado-lib
phase: execution          # contract | gate | plan | execution | verification | rework | report
status: IN_PROGRESS       # IN_PROGRESS | WAITING_USER | DONE | PARTIAL | BLOCKED
mode: full                # lean | full
verification_round: 1
max_rounds: 5
gate: approved            # pending | approved | assumed (user absent)
updated: 2026-11-15 14:32

## In progress
T2.1 — margin validation (tests first)

## Next step
T2.2 — error message with the maximum allowed installment, then M3 (README)
```

`WAITING_USER` only during the gate or an irreversible decision; the Stop hook lets Claude stop in that status.

## DONE.md — criterion line format

```
- [ ] D1 (R1) — <verifiable criterion> | verify: <command / file / measurement> | attempts: 0
```

- Marks: `[ ]` pending · `[x]` passed (evidence on the next, indented line) · `[!]` failed in the last verification · `[?]` disputed (criterion proved wrong/impossible; only the user decides).
- A criterion written without a gate carries `(provisional)` right after the id: `- [ ] D3 (provisional) (R2) — ...`.
- `attempts` = number of verification rounds in which the criterion **failed** (passed first time = 0). `status.py` flags it as stuck at `limits.max_failures_per_criterion`.
- A `|` inside the criterion text is fine (e.g. a shell pipe); the fields start at ` | verify:` and ` | attempts:`.

Example:

```markdown
# Done criteria

## Task-specific
- [x] D1 (R1) — `calcularParcela(10000, 0.0199, 24)` returns 528.11 ± 0.01 | verify: `npm test -- parcela` | attempts: 0
  - evidence: 12 tests passing in parcela.spec.ts (output in LOG 14:10)
- [!] D2 (R2) — rejects installments above 35% of net salary | verify: `npm test -- margem` | attempts: 2
- [ ] D3 (R3, R4) — README explains install and usage with a runnable example | verify: open README.md and run the example | attempts: 0

## Nothing broken
- [ ] D4 — full suite passes | verify: `npm test` exits 0 | attempts: 0
- [ ] D5 — lint clean | verify: `npm run lint` exits 0 | attempts: 0

## Independent verification
- round 1: 2026-11-15 15:05 — verifier (subagent): REJECTED (D2) — margin computed on gross salary
- round 2: 2026-11-15 15:40 — self-check (no subagent): APPROVED
```

## LOG.md — entry examples

```markdown
## 2026-11-15 15:05 — verification round 1 — D2 failed
Evidence: margin computed on gross salary. Root-cause hypothesis: R2 says "net" but the function only receives gross.
Fix: new `descontos` parameter.

## 2026-11-15 15:40 — criterion corrected (D4, provisional)
Before: "last installment differs by a few cents". After: "last installment differs by at most ((1+i)^n − 1)/i cents".
Why: at 96× / 2.09% the difference reaches R$ 1.61 — Price-table behavior, confirmed by an independent implementation. The new criterion still demands everything the request demands.

## 2026-11-15 16:20 — CHANGE OF APPROACH (D6, 3 failures)
Tried: ... Why it does not work: ... New strategy: ...

## 2026-11-15 16:50 — REGRESSION on resume (D2)
D2 was [x] on 11-12 but fails now (balance 0.06). Hypothesis: last-installment adjustment lost after that session.
```

## REPORT.md

See `assets/templates/REPORT.md`: status line first, then assumptions without gate / provisional criteria corrected, criteria table with evidence, deviations and disputed criteria, blocker (if any), where the result is and how to verify it.
