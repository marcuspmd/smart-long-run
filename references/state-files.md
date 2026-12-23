# State files (`.longrun/`)

`bash {baseDir}/scripts/new-run.sh <slug> [--lean|--full]` creates these from `assets/templates/`. Write their **content** in the configured `language`; keep the **structure** (keys, markers, headings) exactly as below — `scripts/status.mjs` and the Stop hook parse it.

| File | Holds | Changes |
|---|---|---|
| `REQUEST.md` | the user's request, **verbatim**, plus attachments/links it refers to | phase 1; never edited — later messages go in `## Addendum <date>` |
| `SPEC.md` | goal, numbered requirements (R1…), out of scope, assumptions, context, environment, out-of-scope ideas | phase 1; afterwards only with user approval (except adding out-of-scope ideas) |
| `DONE.md` | done criteria (D1…), each with *how to verify*, status and attempts | criteria: phase 1 (provisional ones may be corrected, see SKILL.md); status: phases 4–5 |
| `PLAN.md` | stages (`parallel` / `sequential`) of steps T<n>.<k> linked to criteria, with how / check / done | phase 2 (`plan.mjs draft`, every mode); marks and `done:` lines by `plan.mjs start / done` in phase 3 |
| `LOG.md` | append-only diary: attempts, failures, root-cause hypotheses, decisions, approach changes | always — your entries with `log.mjs <state_dir> "<title>" "<body>"` (real clock); the scripts write their own |
| `STATE.md` | resume pointer: run, phase, status, round, gate, budget, in progress, next step | before and after every significant step |
| `REPORT.md` | final report | phase 6 |
| `usage.json` | the sessions that own the run, phase snapshots, end mark — machine-written by `session.mjs`, `usage.mjs` and the stop hook | every checkpoint; never edit by hand |
| `contract.lock.json` | the sealed contract: hashes of `REQUEST.md` and of each criterion, the baseline of the project's test files, acknowledged findings — written by `guard.mjs` | at the gate; never edit by hand |
| `procs.json` | background processes started with `procs.mjs` (pid, name, command, log under `tmp/procs/`); the stop hook holds a final status while one is alive and `REPORT.md` lists the live ones | `procs.mjs start / stop` (stop: SIGTERM → up to 3 s → SIGKILL, marked stopped only when dead; a start with unreadable `ps lstart` warns "identity not verified"); never edit by hand |
| `inbox.jsonl` | the user's notes from the dashboard and where each went (`note` / `cancel` / `delivered` events, append-only) — written by `dashboard.mjs` and `inbox.mjs`; delivered by `inbox-hook.mjs`, the stop hook, `plan.mjs` and the briefs | whenever the user writes a note; never edit by hand |
| `evidence.jsonl` | one record per command `verify.mjs` ran: criterion, command, exit code, time, output tail | every `verify.mjs` run; never edit by hand |
| `evidence/` | screenshots, recordings, traces and e2e HTML reports by criterion (`evidence/D17/<time>/…`) and their index `evidence/index.jsonl` | `verify.mjs` (what an e2e command wrote) and `evidence.mjs attach` (browser screenshots); shown by the dashboard and in `REPORT.md` via `evidence.mjs markdown` |
| `verification/round-<n>.md` | the independent verifier's answer for round n, verbatim — written by `verification.mjs record` | every verification round; never edit by hand |
| `verification/rounds.jsonl` | one record per round: who, model, when, final verdict, verdict per criterion | every verification round; never edit by hand |

A finished run is archived when `new-run.sh` starts the **same slug** again (when `state.archive: true`): to `.longrun/<slug>/archive/<timestamp>-<slug>/` with `state.per_run_dir: true` (default), to `.longrun/archive/<timestamp>-<slug>/` in flat mode. Runs with other slugs live side by side in `.longrun/`.

---

## STATE.md

```markdown
# State

run: consignado-lib
phase: execution          # contract | gate | plan | execution | verification | rework | report
status: IN_PROGRESS       # IN_PROGRESS | WAITING_USER | DONE | PARTIAL | BLOCKED | PAUSED
mode: full                # lean | full
verification_round: 1
max_rounds: 5
gate: approved            # pending | approved | assumed (user absent)
started: 2026-11-15 13:05
budget_time: 3h           # "90m", "3h", "1h30m" | none
budget_tokens: 5M         # "500k", "5M" | none — uncached input + output + cache writes
budget_since:             # set when a PAUSED run resumes with a new budget (empty = started)
stop_reason: none         # none | time_limit | token_limit | user | done_refused | no_progress | hook_limit | waiting_user_decision
updated: 2026-11-15 14:32

## In progress
T2.1 — margin validation (tests first)

## Next step
T2.2 — error message with the maximum allowed installment, then M3 (README)
```

`WAITING_USER` only during the gate or an irreversible decision; the stop hook lets the agent stop in that status.
`gate: approved | assumed` is what triggers the seal of the contract (the next `usage.mjs --check`, or the stop hook). A manual `guard.mjs seal` before that is refused (exit 3): record the approval first. A lock sealed early by an older version gets `gate`, `gate_was` and `gate_at` filled in when the gate closes.
`PAUSED` when the budget ran out or the user asked to stop; `stop_reason` says which (`time_limit` | `token_limit` | `user` — paused at the user's request, so the report shows it as a pause, not a failure). It is resumable — `new-run.sh` will not overwrite it without `--force`. `PARTIAL` with `stop_reason: done_refused` is a `DONE` the records did not support (criteria not passed or blocking integrity findings): the stop hook set it after refusing it twice. The hook also sets `BLOCKED` with `no_progress` / `hook_limit` (it stopped forcing continuations), `PAUSED` with the budget's reason, and `PARTIAL` with `waiting_user_decision` (only `[?]` criteria were left). `attempts` counts every failed check of the criterion: `plan.mjs done --verify` and the verifier rounds. Budget fields: `references/budget-and-models.md`.

## PLAN.md — stages and steps

Drafted by `plan.mjs draft` from the `after:` / `files:` of DONE.md, then detailed by hand. Parsed by `state.mjs` (`parsePlan`) — keep the shapes:

```
## Stage 1 — Shared contracts · sequential
> Sequential: D13 alone; waits for nothing.
- [x] T1.1 Zod schemas for aircraft, flights and maintenance (D13) | files: packages/shared/** | by: main
  - context: copy apps/api/src/modules/aircraft/presentation/aircraft.dto.ts; exposes `AircraftSchema`, `FlightLogSchema` from packages/shared/src/index.ts; zod 4 (`z.uuid()`)
  - how: aircraft.ts / flight-log.ts / maintenance.ts with registration normalisation; re-export from index.ts
  - check: `pnpm --filter @embraer/shared test`
  - done: 2026-11-27 10:46 — schemas + 12 tests; registration upper-cased and trimmed · files: packages/shared/src/aircraft.ts, …

## Stage 2 — Base UI · parallel
> Parallel: D3, D12 do not depend on each other and touch different files (after D13) — one subagent per step, all in the same turn.
- [~] T2.1 Status badges (D3) | files: apps/web/src/components/StatusBadge* | by: subagent
  - how: …
- [ ] T2.2 API client with demo fallback (D12) | files: apps/web/src/api/**, apps/web/src/mocks/** | by: subagent
  - how: …
```

- Stage header: `## Stage <n> — <name> · parallel | sequential` (also `Etapa`, `paralelo`, `sequencial`). Text may follow the mode (`## Stage 8 — x · parallel by file`); a `## Stage N …` heading that is not recognized is a plan warning. An umbrella criterion's `files:` warning skips criteria already reached through `after:`. The step brief header carries `model: "<models.implement>"` (omitted when `inherit`). A run mixes both, in the order the dependencies give.
- Stage headings accept "— text" after the mode, e.g. `## Etapa 8 — x · paralelo — por arquivo`.
- Step line: `- [ ] T<stage>.<k> <title> (D…) | files: … | by: main | subagent | <who>`; marks `[ ]` pending · `[~]` in progress · `[x]` done · `[!]` failed. Detail lines are indented `- context:` / `- how:` / `- check:` / anything; `context:` is what a subagent reads first instead of exploring the repo — the files to open (the pattern to copy, the code it uses) and the exact interfaces it consumes and exposes (signatures, types, routes, names), so parallel steps agree without talking; `- done:` is written by `plan.mjs done --summary`.
- A step's own `| after: T1.1, D3` is honoured for "ready now" (a step id waits for that step, a criterion id for its delivery).
- A stage is a view, not a barrier: a step may start as soon as every criterion it waits for (`after:`) is delivered and its files are free — `plan.mjs done` prints `ready NOW: …`, `STATE.md` "Next step" and the stop hook list it.
- Progress = steps done / total. `plan.mjs start` and `done` also rewrite `STATE.md` "In progress" / "Next step" (stage n/m, %, the steps running); the "In progress" line reads "Stage n/m (mode) · N/M steps (p%)" while a stage is active and "steps N/M (p%)" otherwise. They also log `step started` / `step done` with what was built, the files (from git, filtered by the step's `files:`) and how long it took (`took:`). The first `start` logs `plan final` (the stages and steps as filled in, not the drafted skeleton) and snapshots the phase change for usage at once, so the time per phase is right even when the whole execution runs in one turn.
- Warnings while the run plans or executes (`status.mjs`, `usage.mjs --check`, stop hook): no plan, template, steps still `<fill…>`, a parallel stage whose steps ran `by: main`, a criterion whose `files:` covers ≥ 3 others, a fully serial schedule.

## SPEC.md — `## Environment`

Optional section (`## Ambiente` in a Portuguese run). Lines of the form `NAME=value` (optionally after `- `, optionally in backticks) are exported before **every** command `verify.mjs` runs — the same for the main session and the verifier. The value must be a single shell word: quote values with spaces (`X="a b"`). Other lines are not run, and `verify.mjs --lint` reports them as `ENV BROKEN` (it also checks the prefix and command); a failure caused by the Environment says "fix SPEC.md Environment". Example:

```markdown
## Environment
- `DATABASE_URL=postgres://localhost/test`
- `APP_NAME="my app"`
```

It is sealed with the contract (`env_sha` in `contract.lock.json`): changing it after the gate is the `env-changed` finding, which cannot be acknowledged — a different environment can turn a failing check green, so it goes through the user (`guard.mjs seal --force --reason`).

## DONE.md — criterion line format

```
- [ ] D1 (R1) — <verifiable criterion> | verify: <command / file / measurement> | attempts: 0
```

- Marks: `[ ]` pending · `[x]` passed (evidence on the next, indented line) · `[!]` failed in the last verification · `[?]` disputed (criterion proved wrong/impossible; only the user decides).
- A criterion written without a gate carries `(provisional)` right after the id: `- [ ] D3 (provisional) (R2) — ...`.
- `attempts` = number of times the criterion **failed**: its own check in `plan.mjs done --verify` or a verification round (passed first time = 0). At `limits.max_failures_per_criterion` change the approach; at twice that, mark it `[?]` and finish the rest. `status.mjs` flags it as stuck at `limits.max_failures_per_criterion`.
- A `|` inside the criterion text is fine (e.g. a shell pipe); the fields start at ` | verify:` and ` | attempts:`.
- `| repeat: N` (1–20, before `attempts:`; the timeout is a total budget for all N runs, the record's `duration_s` is the total and `duration_each_s` the slowest single run; part of the criterion fingerprint — removing or lowering it after the gate is a `criterion_changed` finding) on a command criterion: `verify.mjs` runs the command N times and it passes only when all N pass (N/N); the record keeps `runs` and `passed`. For flaky-prone checks (e2e, concurrency) — one green run is not evidence there (real run: a test that passed 1 of 3).
- Optional scheduling fields, between `verify:` and `attempts:` (which stays last): `| after: D3, D5` (needs their work first) and `| files: src/x/**, src/y.ts` (what its work touches). `scripts/waves.mjs` reads them to say what is ready and what can run in parallel (`references/parallel.md`). They are not part of the contract: changing them after the gate is not a `criterion_changed`.
- **`verify:` that starts with a backticked command is machine-checkable**: `` verify: `npm test` exits 0 `` — `scripts/verify.mjs` runs exactly that command from the project root and it passes on exit code 0 (write the command so that success is exit 0: `! grep -rq TODO src`, not "prints nothing"). A `[x]` on such a criterion is only accepted by `guard.mjs check` when its latest record passed. A command that exits 0 but ran no test (pytest, vitest, jest, mocha, `node --test` reporting 0 tests) fails with `empty_run` in its record; only each runner's real summary line is read (test names and TAP subtest lines are ignored) and any pass count means not empty. `verify.mjs --lint` (run it before the gate) checks each command: `sh -n` syntax errors are BROKEN; special shell parameters inside double quotes (`$#`, `$0`–`$9`, `$@`/`$*` mid-string, `$-`) are WEAK (`$?`, `$$`, `$!` are not flagged) (the shell of the harness expands them before the command sees them). A run that fails is still a FAIL (exit != 0 blocks `[x]`); when the outer shell (`sh:`/`bash:`) reports the error it is annotated "broken command", otherwise "command or script not runnable". A `verify:` that starts with words ("open README.md and run the example", "measure …") is a manual check — yours and the independent verifier's.
- After the gate the text and the verify method of an **approved** criterion are frozen (`guard.mjs` reports `criterion_changed` / `criterion_removed`); marks, evidence lines and `attempts` are free to change. Provisional criteria may be corrected — it is noted in the report.

Example:

```markdown
# Done criteria

## Task-specific
- [x] D1 (R1) — `calcularParcela(10000, 0.0199, 24)` returns 528.11 ± 0.01 | verify: `npm test -- parcela` | attempts: 0
  - evidence: 12 tests passing in parcela.spec.ts (output in LOG 14:10)
- [!] D2 (R2) — rejects installments above 35% of net salary | verify: `npm test -- margem` | attempts: 2
- [ ] D3 (R3, R4) — README explains install and usage with a runnable example | verify: open README.md and run the example | after: D1, D2 | files: README.md | attempts: 0

## Nothing broken
- [ ] D4 — full suite passes | verify: `npm test` exits 0 | attempts: 0
- [ ] D5 — lint clean | verify: `npm run lint` exits 0 | attempts: 0

## Independent verification
- round 1: 2026-11-15 15:05 — verifier (subagent): REJECTED (D2) — margin computed on gross salary
- round 2: 2026-11-15 15:40 — self-check (no subagent tool in this session — deviation logged): APPROVED
```

## LOG.md — entry examples

`verify.mjs` run with ids that all pass writes no LOG entry of its own (`evidence.jsonl` still records it); a failure, or a run of every criterion, writes one. The `step done` entry carries one `- verified: D1 PASS hh:mm` line per criterion of the step verified since it started.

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

## 2026-11-15 14:05 — spawn (explore → flash-lite): map the margin rules in the legacy module

## 2026-11-15 15:20 — spawn (implement → pro, escalated from flash): D2 margin fix
Flash's patch ignored the `descontos` parameter twice.

## 2026-11-15 15:30 — dev server started (PID 48122) for D6 — stopped 15:42
```

Some entries are appended by the scripts themselves — do not write them by hand: `usage: <phase> → <phase>` and `BUDGET WARN / EXCEEDED` (`usage.mjs`), `verify.mjs: 15/17 passed — failed: …` with one line per criterion run (`verify.mjs`), `verification round <n> — REJECTED (…)` with each failure (`verification.mjs record`), `integrity ack` / `contract RE-SEALED` (`guard.mjs`). What the agents did between them (every command, file, spawn) is read from the transcripts by `activity.mjs` and shown live by `dashboard.mjs`.

## REPORT.md

Write it with `node {baseDir}/scripts/report.mjs <state_dir>` (`--stdout` to preview): it fills every section the records hold and leaves `<fill…>` only for the summary sentence, "How to run it" and, if the status needs them, the blocker / pause notes — the stop hook does not let the run close while one is left. With `gate: approved`, provisional criteria added after the gate (follow-ups, findings) appear as one line in "## Criteria added after the gate" (pt "Critérios adicionados depois do gate"), not one by one under "⚠ Assumptions made without a gate"; with `gate: assumed` they stay in ⚠. The verification rounds list shows "round 10 (regular 9)" when early rounds exist (`verification_round` in STATE.md counts regular rounds). Run it again at any time: it rebuilds the sections that come from the records (status line, steps, criteria, rounds, integrity, usage) and keeps your summary, "How to run it" and every section you added ("Bugs found", "Limits"); `--force` rewrites it from scratch. The stop hook refreshes it the same way when the run reaches a final status, so never edit the status line or the criteria table by hand. Layout (`assets/templates/REPORT.md`): status line first, then assumptions without gate / provisional criteria corrected, criteria table with evidence, deviations and disputed criteria, blocker or pause (if any), where the result is and how to verify it, the `## Integrity` block from `guard.mjs check --markdown` and the `## Usage` block from `usage.mjs --markdown`.

## Integrity — `guard.mjs`

`guard.mjs scope <state_dir> <path-prefix-or-glob…>` is the "no file outside the scope changed" check: it lists files changed since the seal (git diff plus untracked, state dir excluded) that match none of the allowed paths, exit 1 if any. The seal records a `preexisting` list (path → hash of the dirty files at the gate); those still unchanged are ignored. A lock sealed by an older version has no list: every change counts (the output says so). Needs a git baseline.

| Finding | Meaning | Way out |
|---|---|---|
| `request_changed` | `REQUEST.md` was edited above `## Addendum` | restore it; later messages go in an Addendum |
| `criterion_changed:D3` / `criterion_removed:D3` | an approved criterion's text or verify method changed after the gate | restore it; if the criterion is wrong, mark it `[?]` and bring it to the user. When the user changes the contract: `guard.mjs seal --force --reason "…"` (logged, shown in the report) |
| `protected:<path>` | a test file that existed at the gate was modified or deleted | undo it, or — when the requirement really changed the test — `guard.mjs ack <id…> --reason "…"`; `--all-protected` acknowledges every not-yet-acknowledged `protected:` finding at once (one LOG entry) |
| `skip:<path>` | a skip / only marker was added (`.skip(`, `xit(`, `@Disabled`, `pytest.mark.skip`, `t.Skip(`, `#[ignore]`…) | remove it, or `ack` with the reason |
| `rejected:D2` | `[x]` on a criterion the latest recorded verification round judged FAILED / NOT VERIFIABLE | fix it, then a new verifier round, recorded with `verification.mjs record` |
| `unreviewed` | every criterion `[x]`, but no verification round recorded | run the independent verifier and record its answer |
| `env-changed` | the `## Environment` of `SPEC.md` changed after the gate | restore it; when the user changes it: `guard.mjs seal --force --reason "…"`. Cannot be acknowledged |
| `unverified:D2` | `[x]` on a command criterion without a passing `verify.mjs` record for its current wording | `node {baseDir}/scripts/verify.mjs <state_dir> D2` |

Protected files: `integrity.protected_paths` (globs) in the config, default = common test locations (`**/*.test.*`, `**/*.spec.*`, `**/*_test.*`, `**/test_*.*`, `**/tests/**`, `**/__tests__/**`, …). The baseline is the git commit at the gate (files already modified then are remembered as they were), or a hash manifest when the project has no git history. The state folder itself is never scanned.

Blocking findings hold the stop hook on `DONE` and appear in `status.mjs`. This makes shortcuts visible, not impossible — the files are on the agent's own machine; what it removes is the silent version.
