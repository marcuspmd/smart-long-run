# Parallel work — what blocks what

A run is not a queue. Most criteria do not depend on each other, and working them one after another in the main session wastes the hours of a long run. The contract says what blocks what. `plan.mjs draft` turns that into **stages** — `parallel` and `sequential`, mixed in dependency order (`waves.mjs --stages` prints the same schedule) — and the steps of a parallel stage go to subagents **at the same time**.

## 1. Declare it in DONE.md (phase 1)

Two optional fields on a criterion line, **before** `| attempts:` (which stays last):

```
- [ ] D3 (R2) — maintenance-due computed by hours, cycles and days | verify: `pnpm test src/aircraft/application` | files: src/aircraft/application/** | attempts: 0
- [ ] D4 (R2) — GET /aircraft/:id/maintenance-due exposed | verify: `pnpm test src/aircraft/presentation` | after: D3 | files: src/aircraft/presentation/** | attempts: 0
- [ ] D8 (R4) — Discrepancy aggregate: OPEN, DEFERRED, CLOSED | verify: `pnpm test src/discrepancies/domain` | files: src/discrepancies/** | attempts: 0
```

- `after: D3, D5`: this criterion needs their work first (it uses their code, data or output). No `after:` means it waits for nothing. Declare a real dependency only, not an order you happen to prefer: every false `after:` costs parallelism.
- `files: <path or glob>, …`: what its work will create or change, as narrow as the work. `src/x/**` covers the folder; `src/components/Header*` covers only names starting with `Header` (so it does not collide with `StatusBadge*`); a plain path covers itself and what is under it. A criterion without `files:` may touch anything, so it never runs alongside another. A criterion whose `files:` covers the others (`apps/web/**` for "the whole suite passes") blocks every stage: that is a check of the whole and belongs in "Nothing broken".
- Both are **scheduling hints, not contract**: they stay out of the sealed hash, so correct them whenever the work shows they are wrong (log the change). `Nothing broken` criteria are checks of the whole and are not scheduled; they run in verification.

Shared wiring files (a module that registers every feature, a barrel `index.ts`, a router, a DI container, a migration index) belong to **no** batch item: leave them out of `files:` and add those lines yourself in the main session after the wave. Otherwise every criterion would list them and nothing could run in parallel.

## 2. Run stage by stage (phase 3)

`plan.mjs draft` writes the stages into PLAN.md — and refuses when no open criterion declares `files:` / `after:` (every step would be serial): declare them, or pass `--serial "why"` only when subagents cannot be used here (logged) — shared files are not a reason: declare them in `files:` and the scheduler puts those criteria in sequence; `plan.mjs` (no command) shows `steps 4/16 (25%) · stage 2/8 parallel · now: T2.1, T2.2`. For a **parallel stage**:

1. `plan.mjs start T2.1 T2.2 T2.3` marks them `[~]` `by: subagent` and prints one **brief** per step (headed with `model: "<models.implement>"`, omitted when `inherit`, so pass it to the spawn; what to build, its plan, criteria, the only files it may touch, its own check, what to answer). Spawn one subagent per brief **in a single message** — several spawn calls side by side, as background tasks — with the spawn tool `env.mjs` names (Agent in Claude Code, `invoke_subagent` in Antigravity, `spawn_agent` in Codex), class `implement`. `plan.mjs brief T2.1` prints a brief again.
   - `--by main` on a step of a parallel stage is refused (exit 3) unless `--deviation "why"` — logged as `deviation: stage N`, shown in the report. "It is small" is not a reason; "this agent has no subagent tool" is.
   - Start each subagent's description / Role with its step id (`T2.1 Header…`). `plan.mjs done T2.1` confirms `by: subagent` from the run's transcripts (Claude Code, Antigravity, Codex, Gemini CLI): the subagent that names the step, else the earliest free one that started after `start`. Confirmed → `by: subagent · confirmed: <provider> <id>` in LOG.md. None behind a parallel step → refused (exit 3): launch it, or `start --by main --deviation "why"`. None behind a step that runs alone → recorded `by: main`. No transcript to read → `(unconfirmed)`.
   - At DONE the stop hook does the same match for every step and for the verifier rounds, and holds the run when a claimed subagent never ran.
   - A repeated `start` of a running step or `done` of a recorded one changes nothing (one LOG.md entry each); `done --force` replaces a step's record.
   - It also takes the schedule from **DONE.md** (`files:` / `after:`), not from the stage labels of PLAN.md: criteria the contract lets run together that the main session did itself hold `DONE`, even if the plan was relabelled `sequential`. The only excuse is a logged `deviation:` saying subagents cannot be used here (no spawn tool, spawning denied or failing) — size or cost arguments are refused.
   - Claude Code, Codex and Antigravity: `install-hook.sh` also installs `edit-guard.mjs` as a PreToolUse hook. While the run is IN_PROGRESS, the main session's file writes (Write/Edit, `apply_patch`, `write_file`/`edit_file`) and shell redirections (`>` / `tee`, an inline `apply_patch`) to a parallel step's `files:` — or to the tests named after them — are denied with the `plan.mjs start` line to run instead. Subagents pass (Claude Code and Codex: the call carries `agent_id`; Codex and Antigravity: the subagent has its own thread / conversation id); so do steps that are done or have a valid deviation, and shared wiring left out of `files:`. Gemini CLI has no guard: its subagents' tool calls cannot be told apart from the main session's — there only `plan.mjs start`/`done` and the stop hook hold the line.
   - The gate is at the step, before the work: `plan.mjs start` uses the same DONE.md schedule (relabelling the plan does not help), and `plan.mjs done` refuses a step that was never started or that the main session did without a valid deviation.
2. **While they run, end your turn — where a finished subagent wakes you** (`env.mjs --get wake`: Claude Code and Antigravity). Do not poll their output files, `sleep` or wait for them to go idle: in Claude Code each background subagent's completion wakes you as soon as it lands, and the stop hook lets the turn end while one of yours is still running (it reads the launches and notifications in the transcript). Where nothing wakes you (Codex: `wait_agent`; Gemini CLI, the Claude app, other agents), an ended turn stops the run until the user comes back: wait for each result in this turn, and do other work of the run meanwhile. Polling cost the second web-admin run ~6 min on the critical path: the "idle for 60–90 s" heuristics only noticed a finished subagent a minute or more after it ended.
3. When each returns: review its diff, wire it, `verify.mjs <state_dir> D<n>`, then `plan.mjs done T2.1 --summary "what it built"`.
4. Do **not** wait for the whole stage (a step's own `| after: T1.1, D3` in PLAN.md counts too; the fast-close warning is skipped for a subagent step with a logged `spawn`): when a step finishes, `plan.mjs done` prints `ready NOW: T4.2` for every step whose own `after:` is now delivered and whose files are free — in any stage. Start those in the same turn, while the rest keep running. (In the web-admin run T4.2 needed only T3.2, but waited 7 min for T3.1.)

**Manual end-to-end checks are steps too.** A browser checklist (D18-style: log in, walk each screen, 375 px, the demo mode) took the main session ~8 min after everything else was done. Give it its own step `by: subagent` (class `implement`, with the URLs, accounts and the checklist in `context:`), started as soon as what it walks is delivered — alongside the docs step and an early verification round, not after them. Its screenshots go to `evidence.mjs attach`. Only the servers it needs: start them once, in the background, and tell the subagent they are up.

**Speed comes from the plan.** A subagent starts cold: without `context:` it spends most of its time and tokens re-reading the repo. Before `start`, write each step's `context:` from what you already explored — the files to open, the pattern to copy, the exact interfaces it uses and exposes (function signatures, types, routes, component props, test helpers) — and a `how:` concrete enough to type from. Split a step that would take a subagent more than ~5 min into steps with disjoint `files:`; the slowest step sets the pace of everything that waits on it.

`plan.mjs start` / `done` respect `limits.max_parallel_agents`: steps beyond the cap are printed as "ready next … start each as one finishes", and the stop hook lets the turn end when every active step is a subagent's (`by: subagent`, with or without a suffix such as `(codex)`) and they fill the cap.

A `| by: main` written on a step is not dropped silently: above `limits.handoff_context` the step still goes to a subagent, and `start` prints a note — to keep it in the main session, `--by main --deviation "why"`. The note applies only to steps of a sequential stage; in a parallel stage the step is a subagent's anyway, so nothing is printed.

A **sequential stage** is the same with one step at a time (`--by main`, or one subagent). Past `limits.handoff_context` (150k) it goes to a subagent: `--by main` then needs `--deviation "why"`.

The lower-level view, criterion by criterion:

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
