# How a run works

[← README](../README.md) · [Architecture](architecture.md) · [Commands](commands.md) · [Configuration](configuration.md) · [Dashboard](dashboard.md)

## Phases

```
0. Load config + memory + environment · resume or new run
1. Contract: REQUEST (verbatim) → SPEC (R1…) → DONE (D1…, each with how to verify, what it waits for)  →  one gate with the user
   (the contract is sealed here: request, approved criteria, the project's test files)
2. Plan in stages (plan.mjs draft): parallel stages (independent, disjoint files) and sequential ones, mixed in dependency order; every step detailed (how / check)
3. Execution stage by stage: a parallel stage = one subagent per step, same turn (the turn ends while they run; each completion wakes the agent) · plan.mjs start / done records each step, what it built and the % done
   · a delivered stage gets an early verification round in the background while the next stages run
4. Verification: verify.mjs runs the command criteria · independent verifier (final round: only what early rounds left or what changed) · re-read of the request · guard.mjs check
5. Rework with root-cause hypotheses · change of approach after 3 failures · BLOCKED after 5 rounds
6. Report (DONE | PARTIAL | BLOCKED | PAUSED) written by report.mjs from the records · integrity and usage blocks · learnings → project memory
   (after every step: budget check — 80% → wrap up, 100% → PAUSED)
```

If you are away ("vou sair"), it does not stall at the gate: it records its assumptions, marks its criteria as _provisional_, and puts both at the top of the report for you to review. Before any work, a verifier reviews that contract alone (the contract round); a provisional criterion may then be made more exact, never removed or made easier, and the verifier judges each correction before / after.

## State folder and sessions

Each run has its own folder under `.longrun/<slug>/` and **belongs to the sessions attached to it** — the one that created it, and any that resumed it with `session.mjs attach`:

```
.longrun/
├── current              # the latest run (a convenience; sessions find their own run first)
├── <slug>/
│   ├── REQUEST.md       # the request, verbatim
│   ├── SPEC.md          # requirements, out of scope, assumptions
│   ├── DONE.md          # - [x] D1 (R1) — ... | verify: `npm test` exits 0 | attempts: 1
│   ├── PLAN.md          # stages (parallel / sequential) and steps, with what each delivered
│   ├── LOG.md           # the diary: attempts, failures, root causes, decisions
│   ├── STATE.md         # phase · status · budget · next step  ← resume pointer
│   ├── REPORT.md        # final report (with the Integrity and Usage blocks)
│   ├── usage.json       # sessions that own the run + phase snapshots
│   ├── contract.lock.json  # the contract and test baseline sealed at the gate
│   ├── evidence.jsonl   # what verify.mjs ran: command, exit code, time, output tail
│   ├── verification/    # every independent verifier answer, verbatim (round-<n>.md) + rounds.jsonl
│   └── archive/         # previous iterations of this slug
└── other-task/          # another session's run: not held, not counted, not touched
```

```bash
node scripts/status.mjs            # the run of this session (or the latest one)
node scripts/status.mjs --all      # every run in the project
node scripts/session.mjs show      # which sessions own the run
```

A session that is not attached to a run is never held by the hook and never counted in its usage — including when a run was abandoned and nobody owns it any more.

## Verification rounds

The verifier's answer is never left in the chat: `verification.mjs record <state_dir>` reads it from the verifier's own transcript, verbatim, keeps it in `verification/round-<n>.md` and applies it (`--file answer.md` where transcripts cannot be read; a pasted answer that disagrees with the transcript, or reads like a summary, is refused). Failed criteria become `[!]` with one more attempt, the round goes under "Independent verification" in `DONE.md`, `STATE.md` moves to `rework`, and `LOG.md` gets the failures. Marking `[x]` again without a new approved round is a blocking `rejected:D<n>` finding, and so is finishing with no round at all (`unreviewed`).

## Parallel work

Each criterion may say what it waits for and which files its work touches:

```
- [ ] D4 (R2) — GET /aircraft/:id/maintenance-due exposed | verify: `pnpm test src/aircraft/presentation` | after: D3 | files: src/aircraft/presentation/** | attempts: 0
```

```bash
node scripts/plan.mjs              # steps 4/16 (25%) · stage 2/8 parallel · now: T2.1, T2.2 · next: T2.3
node scripts/plan.mjs report       # "What was done": every step's delivery + files changed since the gate
node scripts/report.mjs            # REPORT.md from the records; leaves <fill…> only for the summary and "How to run it"
node scripts/log.mjs "decision: X" "why"   # a LOG.md entry stamped with the real clock
node scripts/waves.mjs --stages    # the whole schedule: 1 sequential D13 · 2 parallel D3 + D12 · …
node scripts/waves.mjs             # done · ready · waiting (D4 ← D3) · next batch: D3 + D5 + D8
```

The next batch is up to `parallel: N` (`resources.mjs`) ready criteria whose files do not overlap; each goes to its own subagent at the same time. Shared wiring files (modules, barrels, routers) stay with the main session between waves. `after:` / `files:` are scheduling hints, not contract: they may be corrected after the gate. Details: [`references/parallel.md`](../references/parallel.md).

## Integrity checks

```bash
node scripts/verify.mjs            # run every criterion whose verify starts with a `command`; record the result
node scripts/verify.mjs --lint     # before the gate: every command criterion parses (no backtick inside, quotes balanced, `sh -n` ok = else BROKEN; `$#`/`$?` inside double quotes = WEAK)
node scripts/verification.mjs scope --early   # during execution: delivered criteria an early verifier round can judge now
node scripts/guard.mjs check       # exit 3 on a blocking finding
node scripts/guard.mjs ack <id…> --reason "R2 changed what this test must assert"
node scripts/guard.mjs ack --all-protected --reason "…"   # every protected: finding not yet acknowledged, one LOG entry
```

| Finding                                         | Meaning                                                                                                     |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `request_changed`                               | `REQUEST.md` edited above `## Addendum` after the gate                                                      |
| `criterion_changed:D3` / `criterion_removed:D3` | an approved criterion's text or verify method changed                                                       |
| `protected:<path>`                              | a test file that existed at the gate was modified or deleted                                                |
| `skip:<path>`                                   | a skip / only marker was added (`.skip(`, `xit(`, `@Disabled`, `pytest.mark.skip`, `t.Skip(`, `#[ignore]`…) |
| `unverified:D2`                                 | `[x]` on a command criterion that `verify.mjs` never saw pass                                               |

`verify.mjs` also fails a command that exits 0 but ran no test (pytest, vitest, jest, mocha, `node --test`): `empty_run` in the record. A criterion with `| repeat: N` runs N times and passes only N/N. A `## Environment` section of `SPEC.md` (`NAME=value` lines, shell as written, quote values with spaces) is exported before every verify command and sealed with the contract: changing it later is the unackable `env-changed` finding. A failing command is still a FAIL; it is annotated "broken command" only when the outer shell (`sh:`/`bash:`) reports the error, else "command or script not runnable". The report lists criteria no independent round judged under "⚠ Not judged by an independent round".

This makes shortcuts **visible, not impossible**: the files are on the agent's own machine, and a test written _after_ the gate has no baseline to compare with (only its skip markers are caught). What it removes is the silent version — the finding is in `status.mjs`, in the report, and keeps the stop hook from accepting `DONE`. Details: [`references/state-files.md`](../references/state-files.md).

## Usage and budget

```bash
node scripts/usage.mjs --check      # budget: WARN — active 2h31/3h (84%) · tokens 1.9M/5M (38%) → wrap up: ... (plan.mjs done runs it after every step)
node scripts/usage.mjs --markdown   # ## Usage — totals, relative cost, context, per phase, per model, per subagent (goes into REPORT.md)
node scripts/quiet.mjs .longrun/x -- make test   # [quiet] exit 1 · 41s · 2318 line(s) → .longrun/x/tmp/out/… then only the failures and the tail
node scripts/footprint.mjs          # what every request carries before any work (Claude Code, Codex, Antigravity) + how to turn off what is unused
node scripts/footprint.mjs disable claude-code plugin postman@claude-plugins-official   # this project only
node scripts/resources.mjs          # machine: 10 CPUs · load(1m) 7.0 (70% per CPU) · free memory 30%
                                      # parallel: 1 (lowered from 2: load 7.0 on 10 CPUs) · heavy: ok
```

Every run has a budget — **4h of active time and 10M tokens** unless the config or the gate says otherwise; "no limit" is an explicit choice (`none`). When it runs out the run is **PAUSED** — report written, state clean — and "continua de onde parou" resumes it with a new budget.

Tokens = uncached input + output (thinking included) + cache writes, of the main session and every subagent; cache reads are shown but not counted. Time = active time, ignoring idle gaps over 15 min. Both come from the transcripts of the sessions attached to the run:

| Agent       | Source                                                                                    | Checked against                                                                                            |
| ----------- | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Claude Code | `~/.claude/projects/…/<session>.jsonl` + subagents                                        | equals the `usage` of `claude -p --output-format json` (live, 2.1.332)                                     |
| Antigravity | `~/.gemini/antigravity*/brain/<conversation>/…/transcript.jsonl` + subagent conversations | equals the `usage` of `agy -p --output-format json`, plus the subagents it leaves out (live, 1.5.16)       |
| Gemini CLI  | `~/.gemini/tmp/<project>/chats/session-*.jsonl` + subagents                               | the recording code of the released package and fixtures in its format (0.71.1) — **not run live**          |
| Codex       | `~/.codex/sessions/YYYY/MM/DD/rollout-*-<thread>.jsonl` + `spawn_agent` threads           | the rollout and hook formats of the released binary and fixtures in that format (0.162) — **not run live** |
| others      | —                                                                                         | wall clock only; tokens `n/a`, only the time limit applies                                                 |

**What a run really costs is the context.** Every request re-reads it, so the bill is mostly cache reads, which the token budget leaves out. The report adds **Relative cost** (input-token equivalents, `usage.cost_weights`) and **Context**: everything read, and how much was there before any work. In billing-e2e-realistic the main session carried 92k of system prompt, tools, MCP servers and skills plus 49k of earlier conversation, and that was 64% of all context read. `footprint.mjs` (or `/smart-long-run footprint`, answered by the prompt hook with no model call) lists what that fixed part is, per agent, marks what this project actually used, and prints the command that disables the rest for this project. The levers, biggest first, are in [`references/budget-and-models.md`](../references/budget-and-models.md#what-a-run-really-costs-the-context): fewer plugins/MCP servers in the project, a fresh session for the run, `quiet.mjs` for long output, steps in subagents (`plan.mjs start` hands them over past `limits.handoff_context`; a hook resumes the run after a compaction), fewer calls, and a warm cache. Fewer calls save time too: phase 0 is one `boot.mjs`; `plan.mjs done --verify --next` checks a step and starts the next one in one request; `verify.mjs` reuses a pass on unchanged files (the verifier of a regular round always runs fresh); the verifier runs on the model that did the work (`models.verifier: match`); and the main session does not poll with sleep loops ([`docs/specs/speed-and-cost.md`](specs/speed-and-cost.md)). **Cache misses** in the report lists every request that wrote the whole context again, with its cause (model switch, fast mode, effort change, compaction, idle past the TTL) and its extra cost. `--check` and the prompt hook warn when the model, effort or fast mode changes during a run. Each model is weighed at its own prices. Why and the sources (Anthropic and Google docs): [`references/token-economy.md`](../references/token-economy.md).

Older Antigravity versions and its IDE write transcripts without token counts: those runs are reported as time only, never as zero tokens. `node scripts/usage.mjs --doctor` shows the sessions, files and lines behind every number. See [`references/budget-and-models.md`](../references/budget-and-models.md).
