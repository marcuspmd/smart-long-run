# Parallel work — what blocks what

A run is not a queue. Most criteria do not depend on each other, and working them one after another in the main session wastes the hours of a long run. The contract says what blocks what. `waves.mjs` turns that into "ready now", and the ready criteria whose files do not overlap go to subagents **at the same time**.

## 1. Declare it in DONE.md (phase 1)

Two optional fields on a criterion line, **before** `| attempts:` (which stays last):

```
- [ ] D3 (R2) — maintenance-due computed by hours, cycles and days | verify: `pnpm test src/aircraft/application` | files: src/aircraft/application/** | attempts: 0
- [ ] D4 (R2) — GET /aircraft/:id/maintenance-due exposed | verify: `pnpm test src/aircraft/presentation` | after: D3 | files: src/aircraft/presentation/** | attempts: 0
- [ ] D8 (R4) — Discrepancy aggregate: OPEN, DEFERRED, CLOSED | verify: `pnpm test src/discrepancies/domain` | files: src/discrepancies/** | attempts: 0
```

- `after: D3, D5`: this criterion needs their work first (it uses their code, data or output). No `after:` means it waits for nothing. Declare a real dependency only, not an order you happen to prefer: every false `after:` costs parallelism.
- `files: <path or glob>, …`: what its work will create or change. Globs cover their whole folder (`src/x/**`). A criterion without `files:` may touch anything, so it never runs alongside another.
- Both are **scheduling hints, not contract**: they stay out of the sealed hash, so correct them whenever the work shows they are wrong (log the change). `Nothing broken` criteria are checks of the whole and are not scheduled; they run in verification.

Shared wiring files (a module that registers every feature, a barrel `index.ts`, a router, a DI container, a migration index) belong to **no** batch item: leave them out of `files:` and add those lines yourself in the main session after the wave. Otherwise every criterion would list them and nothing could run in parallel.

## 2. Run in waves (phase 3)

```
node {baseDir}/scripts/waves.mjs <state_dir>
  done:     D1 D2 D7
  ready:    D3 D5 D8
  waiting:  D4 ← D3 · D6 ← D5
  next batch (parallel 3): D3 + D5 + D8 — declared files do not overlap: one subagent each
```

1. `resources.mjs` sets N (`waves.mjs` uses it unless you pass `--parallel N`). Log `wave: D3 + D5 + D8`.
2. Spawn one subagent per criterion of the batch **in the same turn**, class `implement` (`complex` after a CHANGE OF APPROACH), as background tasks. Each prompt holds: the criterion line, its requirements from `SPEC.md`, the files it may touch (and **only** those: anything else it needs goes in its answer, not in a file), the project conventions, test-first, and "run only your own tests (`<command of the criterion>`); no full suite, build or install".
3. While they run, the main session does not edit their files. It may do the wiring of the previous wave, read, or plan.
4. When each one finishes: review its diff, do the wiring, run `verify.mjs <state_dir> D<n>`. Its record turns it `done` for `waves.mjs`, and what waited on it becomes ready.
5. Re-run `waves.mjs` and launch the next batch as soon as a slot is free. Do not wait for the whole wave to finish.

A batch of one, or `run alone`, is done the usual way (in the main session or by one subagent).

## 3. Limits that still apply

- **Heavy commands one at a time** (`budget-and-models.md` §3). The subagents of a batch run only their criterion's own tests; the full suite, build and installs stay with the main session, between waves.
- **Shared working tree.** The subagents share the checkout, so disjoint `files:` is what keeps them from overwriting each other. A subagent that reports it had to touch a file outside its list: stop the wave, check the diff by hand, fix `files:`.
- **Tokens.** Each subagent starts with a fresh context, so a wave spends more tokens per hour, and `usage.mjs` counts every one of them. Against the WARN threshold, start no new wave.
- **Dependency discovered late** (a subagent finds it needs D3's code): it stops and says so; add `after: D3`, log it, reschedule.

`status.mjs` prints the same `ready / waiting / next batch` line, the stop hook names the independent ready criteria while it keeps the run going, and the dashboard shows `waits for D3` / `ready` / `next batch` on each criterion.
