# Spec — a faster, cheaper run

Status: implemented (2026-12-04)

## Why — measured on 20 real runs (avizo, gia, cost-tracker, essenzza-erp, game-kaggle, embraer, this repo)

| Where it goes | Measured |
|---|---|
| verify.mjs commands | 5.2 h in all; **2.5 h re-ran a command whose previous run had passed**. 2.18 h of that was the main session repeating itself. **0.66 h** had no edit at all in between (main session or subagents) |
| The verifier subagent | always `opus`: 78 verifiers, 2,527 requests, 269M tokens of context. It is the biggest subagent cost once the essenzza-erp run (spawned on opus before the spawn hook enforced models) is set aside |
| Bookkeeping calls in the main session (plan, log, verify, guard…) | 1,226 calls, 32% of its requests, 29% of the context it read. **599 came right after another bookkeeping call** (`plan.mjs done` → `plan.mjs start`, `verify.mjs` → `plan.mjs done`, `log.mjs` → `plan.mjs`) |
| Phase 0 | three calls (`load-config.sh`, `read-memory.sh`, `env.mjs`). `load-config.sh` prints the whole yml with its comments: ~5.5k chars, 72 lines of values |
| Polling in the main session | ~50 `for`/`until` + `sleep` loops of up to 10 min, waiting for a background command or a subagent |
| The scripts themselves | ~50 ms per hook, ~0.3 s for `usage.mjs` on a large run. Not the bottleneck |

The scripts' own outputs are small. The large outputs in the transcripts come from commands the agent chained
onto them (`git status`, `grep`, test output). So "short outputs" ends up as the compact phase-0 call and the
one-line results below, not as a rewrite of every script.

## 1. verify.mjs reuses a pass on identical files

- **Fingerprint of the files**: `git rev-parse HEAD`, plus `git diff HEAD --binary`, plus every untracked,
  not-ignored file (path, size, and a content hash up to 2 MB, else its mtime). The state dir
  (`.longrun/`) is left out. It is computed once per `verify.mjs` call, before any command runs, and stored in
  each record as `tree`. Outside git, or with more than 5,000 untracked files: no fingerprint, no cache.
- **A criterion is skipped** when its latest record has the same criterion hash and command, exit 0, no
  `empty_run`, and the same `tree`. It prints `PASS (cached: passed at 14:05 on these same files)`, and no new
  record is written: the passing one stays the latest, which is what `guard.mjs` checks.
- **Never cached**: `repeat:` criteria (they exist to run N times), `--fresh`, `verification.cache: false`,
  and **the verifier of a regular round** (`--verifier` with a regular round open). The round that can
  approve the run always runs the commands again. An early round's verifier may use the cache.

## 2. Fewer bookkeeping calls

- `plan.mjs done T1 --summary "…" --verify` runs the step's command criteria (`verify.mjs`, cache included)
  before recording. On a failure it prints the failure and records nothing (exit 1).
- `plan.mjs done T1 … --start T2 [T3]`, or `--next` (every ready step, within `limits.max_parallel_agents`):
  starts the next steps in the same call, printing their briefs, with the same rules as `plan.mjs start`.
- `--note "text"` on `start`, `done` and `fail`: one more line (`- note: …`) in that step's LOG entry, instead of
  a separate `log.mjs` call.
- `boot.mjs <dir>` does phase 0 in one call: the config without comments or blank lines, the memory, and the
  `env.mjs` report.

## 3. The verifier matches the work

New default `models.verifier: match` (Claude Code and Gemini CLI). The verifier runs on the strongest model that
did the work it judges:

- the steps of the criteria in the round's scope (`verification.mjs scope`): a subagent step counts with the
  model its transcript shows (`plan.mjs attribute`). A main-session step counts with the main session's model,
  only when it changed files (its `done:` record lists files).
- floor: `models.implement` (sonnet / flash). Nothing known, or nothing readable: `models.complex` (opus / pro).
- An explicit model in `models.verifier` wins, as before.

`verification.mjs scope` prints the model and why ("T2.1–T2.4 by sonnet subagents"). The spawn hook refuses a
verifier **weaker** than that model (never weaker than the work) and, as before, a stronger one.

## 4. No polling in the main session

`edit-guard.mjs` denies the main session of a run IN_PROGRESS a shell loop that sleeps (`for`/`while`/`until`
with `sleep`). It suggests instead starting the command in the background and waiting for its notification
(Claude Code `run_in_background`, or the Monitor tool), or ending the turn while subagents run (you are woken).
Subagents are left alone. `limits.no_polling: false` turns it off.

## Not done

- Running independent light commands of one `verify.mjs` call in parallel: tests that share a database or ports
  would collide. Heavy commands stay one at a time.
- A per-criterion fingerprint (only the files a criterion depends on) would skip more (1.57 h of re-runs had an
  edit in between), but a test command's inputs cannot be known safely.
