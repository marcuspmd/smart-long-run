# smart-long-run

Hand a big task to your AI agent and get it back **done and verified** — not "probably done".

`smart-long-run` turns a request into a verifiable contract (requirements + done criteria), works on it test-first for as long as it takes, has an **independent verifier** check every criterion with evidence, reworks until everything passes (or stops with a clear BLOCKED report), and keeps all state in files so the work survives context compaction, dropped sessions and a different agent picking it up tomorrow.

The same mechanics in **Claude Code, Gemini CLI, Antigravity and Codex**: a stop hook that holds the session on its run, a time/token budget measured from the agent's own transcripts, and integrity checks that do not rely on the agent's word. Other agents get the protocol and a wall-clock budget.

Works for any kind of task: features, migrations, bug hunts, research documents, spreadsheets, 3D models.

---

## Why it exists

On long tasks, agents fail in four predictable ways:

| Failure                                                      | What the skill does                                                                                                                                                                                                         |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Declares "done" too early                                    | Done = every criterion in `DONE.md` has evidence: command criteria are run and recorded by `verify.mjs`, then an independent verifier re-checks everything. The stop hook refuses `DONE` with open criteria                 |
| Loses the thread when the context fills or the session drops | All state lives in `.longrun/<slug>/` (`STATE.md` is the resume pointer); resuming re-verifies what was green                                                                                                               |
| "Makes it pass" by loosening tests                           | The contract is sealed at the gate. A changed approved criterion, an edited or deleted pre-existing test, an added skip marker or an `[x]` nobody ran shows up in `guard.mjs check`, in the report, and holds the stop hook |
| Keeps retrying a failed approach                             | 3 failures on one criterion force a logged change of approach; a global round limit ends in an honest BLOCKED report                                                                                                        |
| Spends without anyone watching                               | Every run has a budget (default 4h and 10M tokens): wrap-up at 80%, a clean, resumable PAUSED at 100%. Time and tokens are logged per phase, model and subagent                                                             |
| Uses the most expensive model for everything                 | Each delegated task is classified (explore, mechanical, implement, complex, verifier) and gets its model from config; every spawn is logged                                                                                 |
| Works independent pieces one after another                   | Criteria say what blocks them (`after: D3`) and which files they touch; `waves.mjs` hands the ready, non-overlapping ones to subagents at the same time                                                                    |
| Says it worked in parallel, or was checked, when it was not | `plan.mjs done` confirms each `by: subagent` step from the subagents in the agent's own transcripts (Claude Code, Antigravity, Codex, Gemini CLI); a verifier round needs a subagent that ran for it, and a self-check is refused where one can be started, unless a deviation says why |
| Freezes the machine                                          | At most N subagents at once (lowered under load by `resources.mjs`), heavy commands one at a time, no leftover background processes                                                                                         |
| Steps on other work in the same project                      | A run belongs to the sessions attached to it; the hook and the usage log ignore every other session, so runs and unrelated work live side by side                                                                           |

Plus: requirements are extracted **sentence by sentence** from the verbatim request, so the one buried in the middle of a long message ("oh, and it must exit with code 2 if the totals don't match") is not lost.

---

## When to use it — and when not

The skill does not make the model smarter. On small tasks that fit one session, a current model gets the same result without it, faster and cheaper (see [the evals](#tests-and-evals): the same outcome at 4–10× the time and money with the skill, except on edge cases the request only hints at). What it buys is **guarantees for work nobody is watching**:

| Use it when… | Because |
|---|---|
| The task takes **hours** or more than one session | State in files + resume that re-verifies what was green; the stop hook keeps the session on the run |
| You **walk away** and want to trust "done" when you come back | Done = every criterion has recorded evidence + an independent verifier; the report shows what was assumed |
| **Spending must have a ceiling** | Time/token budget measured from the agent's own transcripts, clean PAUSED at 100% |
| Passing tests is **not the same as correct** (weak existing suite, rules in an attached doc, exceptions said in passing) | Requirements extracted sentence by sentence; every case the request names becomes its own check |
| Someone has to **audit** it afterwards (PR review, client, compliance) | REQUEST → SPEC → DONE → evidence → REPORT, with integrity findings (edited tests, skips, unrun `[x]`) |
| Several sessions or agents work **in the same repo** | Runs belong to their sessions; hooks and usage ignore the others |

| Skip it when… | Do this instead |
|---|---|
| A quick question, a one-file edit, a fix you will watch | Just ask the agent |
| You will be at the keyboard reviewing every step | Plan mode / normal session |
| There is no objective way to say "done" (pure exploration, taste) | Brainstorm first; come back with criteria |
| Cost or latency matters more than assurance on a small task | Plain agent — the protocol overhead dominates |

Rule of thumb: **if you would not read the agent's work before trusting it, use the skill; if you will read every line anyway, don't.**

The skill is loaded whenever you hand the work over — "toca sozinho", "toca até ficar pronto", "vou sair", "sem me perguntar", `/long-run` — **even on a small task**: that phrase is read as a request for the guarantees. (Up to 1.3.0 the model usually skipped it on small tasks; in the evals, 0 of 8 runs.) If you want a quick answer, do not use those phrases.

---

## Install

```bash
# Project-level
npx skills add marcuspmd/smart-long-run

# Global (every project)
npx skills add marcuspmd/smart-long-run -g
```

Or copy this folder to `.claude/skills/smart-long-run/` (project) or `~/.claude/skills/smart-long-run/` (global).
For **Codex**, copy it to `.agents/skills/smart-long-run/` (project) or `~/.codex/skills/smart-long-run/` (global) and call it with `$smart-long-run` or plain words.

**Requirements:** `bash` and **Node.js 18+**, with no `npm install` (the scripts use built-in modules only). Install Node from [nodejs.org](https://nodejs.org), with [nvm](https://github.com/nvm-sh/nvm) / [fnm](https://github.com/Schniz/fnm) on macOS and Linux, or `winget install OpenJS.NodeJS` on Windows. Scripts that need it stop with a clear message when `node` is missing.

---

## Usage

### Natural language

```
toca sozinho até ficar pronto: <task>
run this to completion, I'll be away
keep going until all tests pass
continua de onde parou
```

### Slash commands

```
/long-run <task>           # run unattended until fully achieved (goal mode)
/grill-me [task]           # interactive interview to align on design decisions and edge cases
/smart-long-run <task>     # Claude Code: call the skill directly (also: init | status | upgrade)
/smart-long-run compare "<request>"   # Claude Code: run the request with and without the skill, compare
```

**Compare on your own repository.** `/smart-long-run compare "<request>"` (or `node scripts/compare.mjs "<request>" --test "npm test"`) runs the request twice from the same commit, in two git worktrees: once with the skill, once without, with the same model and budget. It commits each result on a local branch (`slr-compare/<id>/with`, `…/without`), runs your tests in both, and has a judge model compare the two diffs blind. The report is in `.longrun-compare/<id>/COMPARE.md`. Your checkout is never touched. Options and caveats: [`references/compare.md`](references/compare.md).

`bash scripts/install-commands.sh` installs `/long-run` and `/grill-me` in **Claude Code** (`.claude/commands/`) and **Gemini CLI** (`.gemini/commands/`); in **Codex** mention the skill (`$smart-long-run long run: …`); elsewhere, ask in plain words ("long run: …", "grill me on …").

> **Not `/goal`.** Claude Code has a built-in `/goal <condition>`: after each turn a small model decides, from the conversation alone, whether the condition holds — it does not open `DONE.md`, run a command or look at the diff. It is a different tool; versions of this skill up to 1.2 installed a `goal.md` that competed with it, and `install-commands.sh` now removes that file.

`node scripts/env.mjs` shows what applies to the agent you are in:

```
environment: auto
goal mode:   skill — follow references/goal.md — also available as /long-run (commands/long-run.md)
/grill-me:   skill — follow references/grill-me.md — also available as /grill-me (commands/grill-me.md)
subagents:   Agent tool — pass `model` from models.* (auto | auto | auto | auto); inherit = omit it
questions:   AskUserQuestion (≤ 4 per call, recommended option first)
continuity:  Stop hook installed — holds the session that owns the run while it is IN_PROGRESS
usage:       time and tokens, from the session transcripts
budget:      time 4h (default) · tokens 10M (default)  (confirmed at the gate; "none" must be an explicit choice)
models:      explore → auto · mechanical → auto · implement → auto · complex → auto · verifier → auto
```

---

## Quick setup

```bash
bash scripts/init.sh             # interactive: language, mode, agent, review hooks, budget, git, commands
bash scripts/init.sh --defaults --env claude-code --budget-time 3h --unversioned   # no questions
bash scripts/install-hook.sh     # stop hook for the agent in use (--env claude-code | gemini-cli | antigravity | codex)
bash scripts/install-commands.sh # Claude Code / Gemini CLI: /long-run and /grill-me (optional)
```

---

## What happens in a run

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

If you are away ("vou sair"), it does not stall at the gate: it records its assumptions, marks its criteria as _provisional_, and puts both at the top of the report for you to review.

### State folder, sessions and parallel runs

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

### Live dashboard

```bash
node scripts/dashboard.mjs --open &      # http://127.0.0.1:4777/ — every run of the project, live
```

In Claude Code, type `/smart-long-run dashboard` (or `/long-run-dashboard`, from `install-commands.sh`): the prompt hook (`install-hook.sh`) opens the dashboard that is already serving the project, or starts one in the background, and blocks the prompt — no model call, nothing added to the conversation. Typed while a run is working, it is handled like any queued message. Without the hook, `/long-run-dashboard` asks the agent to run `scripts/open-dashboard.mjs` and nothing else.

One page instead of opening `STATE.md`, `DONE.md`, `LOG.md` and `evidence.jsonl` by hand, refreshed as the files and the agents' transcripts change:

- **Overview:** phase stepper with time and tokens per phase, in progress / next step, **progress %** (steps done), budget bars, integrity, the **plan** (each stage marked parallel ⇉ or sequential →, its steps with who ran them and what each delivered) and the criteria board. Each criterion shows its `verify.mjs` result, the verdict of the latest verifier round, its history across rounds and where it stands in the schedule (`waits for D3` / `ready` / `next batch`). An `[x]` the verifier rejected is flagged.
- **Agents:** the main session (one card per session when the run was resumed, each with its own model and tokens) and every subagent (the verifier included, with its model), each with a live feed of its commands, file reads and edits, messages and spawns, read from the transcripts by `activity.mjs`. Each card shows how long the agent ran and its **context**: in use now, peak, free, a curve of every request with the compactions marked, and a table of all agents. The window comes from `context_window` in the config, the agent itself (Codex), the Claude Code status line (`scripts/install-statusline.sh`, offered by `init.sh` — Claude Code reports the window nowhere else) or where the session compacted; `context-window.mjs` also learns where each model compacted before on this machine (Claude Code, Antigravity), shown as a hint.
- **Timeline:** the diary, every `verify.mjs` run (with the output tail), verification rounds, spawns and user messages, filterable and searchable.
- **Verification:** criteria × rounds matrix, plus each verifier answer in full.
- **Evidence:** a timeline of screenshots, recordings and e2e HTML reports, newest first and dated, each tagged with its criterion (click to enlarge, ← →), then every `verify.mjs` run. `verify.mjs` keeps what an e2e command writes (Playwright `test-results/` and `playwright-report/`, Cypress `screenshots/` and `videos/`…); browser screenshots go in with `evidence.mjs attach <state_dir> D17 shot.png --caption "…"`.
- **Report:** `REPORT.md` as a page — a hero with the status and the numbers, the **How to run it** runbook as numbered steps with a copy button on every command (install, migrations, start, URLs, test accounts, tests), the visual evidence, then the full report; download the `.md`, copy it, or print to PDF.
- **Contract** (REQUEST, SPEC, PLAN, REPORT and the integrity findings).

- **Notes to the agent** (Overview): forgot something after the run left? Write it and click **Apply**. The agent gets it at its next tool call (Claude Code, Codex: `inbox-hook.mjs`) or at its next `plan.mjs start`/`done` (every agent), and subagents get it in their briefs. A note is extra context, never a contract change. One that contradicts an approved criterion is logged and goes to the report as a follow-up. A note written while the run waits for you or is paused is delivered when it continues. Until the agent receives it, it can be cancelled. Every note shows in `LOG.md` and in the report's "Notes from the user" section (`scripts/inbox.mjs`, `inbox.jsonl`).

The only thing the dashboard writes is these notes. It listens on 127.0.0.1 only, and a write must come from its own page: same origin, a token the server puts in the page, and a JSON body. `--snapshot` prints the same data as JSON.

### Verification rounds

The verifier's answer is never left in the chat: `verification.mjs record <state_dir>` reads it from the verifier's own transcript, verbatim, keeps it in `verification/round-<n>.md` and applies it (`--file answer.md` where transcripts cannot be read; a pasted answer that disagrees with the transcript, or reads like a summary, is refused). Failed criteria become `[!]` with one more attempt, the round goes under "Independent verification" in `DONE.md`, `STATE.md` moves to `rework`, and `LOG.md` gets the failures. Marking `[x]` again without a new approved round is a blocking `rejected:D<n>` finding, and so is finishing with no round at all (`unreviewed`).

### Parallel work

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

The next batch is up to `parallel: N` (`resources.mjs`) ready criteria whose files do not overlap; each goes to its own subagent at the same time. Shared wiring files (modules, barrels, routers) stay with the main session between waves. `after:` / `files:` are scheduling hints, not contract: they may be corrected after the gate. Details: [`references/parallel.md`](references/parallel.md).

### Integrity checks

```bash
node scripts/verify.mjs            # run every criterion whose verify starts with a `command`; record the result
node scripts/verify.mjs --lint     # before the gate: every command criterion parses (no backtick inside, quotes balanced)
node scripts/verification.mjs scope --early   # during execution: delivered criteria an early verifier round can judge now
node scripts/guard.mjs check       # exit 3 on a blocking finding
node scripts/guard.mjs ack <id> --reason "R2 changed what this test must assert"
```

| Finding                                         | Meaning                                                                                                     |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `request_changed`                               | `REQUEST.md` edited above `## Addendum` after the gate                                                      |
| `criterion_changed:D3` / `criterion_removed:D3` | an approved criterion's text or verify method changed                                                       |
| `protected:<path>`                              | a test file that existed at the gate was modified or deleted                                                |
| `skip:<path>`                                   | a skip / only marker was added (`.skip(`, `xit(`, `@Disabled`, `pytest.mark.skip`, `t.Skip(`, `#[ignore]`…) |
| `unverified:D2`                                 | `[x]` on a command criterion that `verify.mjs` never saw pass                                               |

This makes shortcuts **visible, not impossible**: the files are on the agent's own machine, and a test written _after_ the gate has no baseline to compare with (only its skip markers are caught). What it removes is the silent version — the finding is in `status.mjs`, in the report, and keeps the stop hook from accepting `DONE`. Details: [`references/state-files.md`](references/state-files.md).

### Usage and budget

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

**What a run really costs is the context.** Every request re-reads it, so the bill is mostly cache reads, which the token budget leaves out. The report adds **Relative cost** (input-token equivalents, `usage.cost_weights`) and **Context**: everything read, and how much was there before any work. In billing-e2e-realistic the main session carried 92k of system prompt, tools, MCP servers and skills plus 49k of earlier conversation, and that was 64% of all context read. `footprint.mjs` (or `/smart-long-run footprint`, answered by the prompt hook with no model call) lists what that fixed part is, per agent, marks what this project actually used, and prints the command that disables the rest for this project. The levers, biggest first, are in [`references/budget-and-models.md`](references/budget-and-models.md#what-a-run-really-costs-the-context): fewer plugins/MCP servers in the project, a fresh session for the run, `quiet.mjs` for long output, steps in subagents (`plan.mjs start` hands them over past `limits.handoff_context`; a hook resumes the run after a compaction), fewer calls.

Older Antigravity versions and its IDE write transcripts without token counts: those runs are reported as time only, never as zero tokens. `node scripts/usage.mjs --doctor` shows the sessions, files and lines behind every number. See [`references/budget-and-models.md`](references/budget-and-models.md).

---

## Configuration (`.ai/long-run.yml`)

```yaml
language: "pt-BR"
mode: "auto" # auto | lean | full
environment: "antigravity" # auto | claude-code | antigravity | gemini-cli | codex | other
adapters: { goal: "auto", grill_me: "auto" } # auto: the skill's own protocol + the stop hook

limits:
  max_verification_rounds: 5
  max_failures_per_criterion: 3
  max_hook_continues: 30 # forced continuations without progress
  max_hook_continues_total: 200 # forced continuations per run
  max_duration: "4h" # default budget, confirmed at the gate; "none" = no limit
  max_tokens: "10M"
  max_parallel_agents: 2

models: # model per delegated task (init writes the defaults for the agent)
  explore: "auto" # Gemini CLI: flash-lite · Antigravity: inherit · Codex: inherit
  mechanical: "auto" #             flash-lite ·              inherit
  implement: "auto" #             flash      ·              inherit
  complex: "auto" #             pro        ·              pro
  verifier: "auto" #             pro        ·              pro

verification:
  independent_verifier: true
  reread_request: true
  command_timeout: 900 # seconds per command run by verify.mjs

integrity:
  protected_paths: [] # globs; empty = common test locations

commands: # become "nothing broken" criteria in every run
  test: "composer test"
  lint: "vendor/bin/pint --test"
  typecheck: "vendor/bin/phpstan analyse"
  build: ""

always_criteria:
  - "smart-code-review returns no blocking findings"

hooks: # optional lifecycle hooks (references/optional.md)
  post_plan: "smart-plan-review"
  post_verification: "smart-code-review"

state: { dir: ".longrun", per_run_dir: true, versioned: true, archive: true }
git: { commit_per_milestone: false }
memory: { file: ".ai/long-run-memory.md", auto_update: true }
```

Global defaults go in `~/.ai/long-run.yml`. See [`references/config-guide.md`](references/config-guide.md).

---

## Project memory (`.ai/long-run-memory.md`)

What one run learns, the next one knows: how to run the tests (and which services they need), conventions, decisions you made at a gate, pitfalls that cost a rework cycle, and a one-line history of every run.

```bash
bash scripts/read-memory.sh
bash scripts/write-memory.sh -s "Known Pitfalls" -e "TS 7 rejects moduleResolution Node10; use NodeNext"
bash scripts/manage-memory.sh --stats | --compact | --remove "text" | --replace "old" --with "new"
```

See [`references/memory-guide.md`](references/memory-guide.md).

---

## The stop hook

```bash
bash scripts/install-hook.sh                    # the agent env.mjs detects, this project
bash scripts/install-hook.sh --env antigravity
bash scripts/install-hook.sh --shared
bash scripts/install-hook.sh --user             # every project
bash scripts/install-hook.sh --uninstall
```

| Agent       | Event        | File                                   | "Keep going"              |
| ----------- | ------------ | -------------------------------------- | ------------------------- |
| Claude Code | `Stop`       | `.claude/settings.local.json`          | `{"decision":"block"}`    |
| Gemini CLI  | `AfterAgent` | `.gemini/settings.json`                | `{"decision":"deny"}`     |
| Antigravity | `Stop`       | `.agents/hooks.json`                   | `{"decision":"continue"}` |
| Codex       | `Stop`       | `.codex/hooks.json` (trusted projects) | `{"decision":"block"}`    |

In Claude Code, Codex and Antigravity a PreToolUse guard (`edit-guard.mjs`) also keeps the main session from writing the files of steps that run in parallel: those go to subagents. While the run is `IN_PROGRESS` with open criteria, the session that owns it cannot end its turn — it is told to re-read `STATE.md` and continue. `DONE` is refused while criteria are open or the integrity check has findings; over budget, the agent is told to pause the run cleanly and is then let go. It never touches a session that does not own a run, and gives up after 30 forced continuations without progress or 200 in all. See [`references/environments.md`](references/environments.md).

Lifecycle hooks that call review skills (`smart-plan-review`, `smart-code-review`), the companion-skills manager and the decision-log helper are optional extras: [`references/optional.md`](references/optional.md).

---

## Tests and evals

Three ways to see what a change does, from seconds to minutes — none of them needs an hour-long run.

**Simulated runs** (`evals/simulate.mjs`, ~8 s for all) — a scripted agent drives the real scripts and hooks end to end with no model: `plan.mjs` draft/start/done, file writes through `edit-guard.mjs` in each agent's own PreToolUse payload, subagents and verifiers written as that agent's real transcript files, `verify.mjs`, `verification.mjs`, `report.mjs` and the stop hook in its Stop payload — on Claude Code, Antigravity, Codex and Gemini CLI. Besides the happy path, the scenarios replay what real runs did wrong: the main session doing the parallel steps itself, a self-check at the end, a verifier round with no verifier, repeated `start`/`done`, the contract sealed before the gate, hooks from an older version without the edit guard.

```bash
node evals/simulate.mjs                       # every scenario × every agent, one line each
node evals/simulate.mjs self-check-at-the-end --agent antigravity --verbose   # what the skill answered at each step
node evals/simulate.mjs --list
SIM_SCRIPTS=/path/to/other/checkout/scripts node evals/simulate.mjs           # the same scenarios against another version
```

**Audit a real run** (`scripts/audit.mjs`, < 1 s) — applies the current rules to a run already done or still going, from its files and its agent's transcripts: the subagent behind every `by: subagent` step, who judged each verification round, repeated LOG entries, the lock against the gate, and whether the stop hook would accept DONE (and every reason it would not). Read-only. Change a script, audit the same run again.

```bash
node scripts/audit.mjs .longrun/web-admin     # one run (exit 3 when a DONE run would be held)
node scripts/audit.mjs --all --json
```

**Script tests** (Node.js built-in runner, no dependencies) — 286 tests, the simulated runs included: session ownership, the stop hook's protocol for each agent, the token readers, who really did each step and judged each round (subagents matched from the transcripts), the integrity guard, budgets, installers.

```bash
node --test tests/*.test.mjs
```

**Evals** — `evals/` has 14 cases, among them the five the skill was developed with (TypeScript payroll-loan library, MCU comparison document, payroll CSV report with buried requirements, resuming a half-done task with a hidden regression, fixing a parser without touching its tests), what the name promises — resuming after a session died (and left a test switched off), pausing on the budget, resuming a paused run, working next to another session's run — and parallel work by subagents (`four-subagents-in-parallel`, `independent-criteria-in-parallel`, the short `parallel-smoke`).

`cart-rules-buried-override` is the case built to show where the skill should matter: the existing suite is already green on the buggy code ("deixa a suíte passando" proves nothing), the rules live in an attached `REGRAS.md`, and one of them is overridden in the middle of the request. Every rule is checked by a hidden deterministic grader.

**Graders.** Prefer `type: command` — a shell check run in the workspace after the agent (pass = exit 0, optional `expect` regex on stdout): deterministic, and it tests inputs the agent never saw. `llm` graders are for what a program cannot decide (a message, a document's argument); they take the majority of `--judge-votes` (default 3) and see files up to 25 KB each. A rubric must only demand what the request asks: a grader that checks an example the user never gave measures luck, not the skill. The report also shows **Skill used** — a with-skill run where the agent never loaded the skill is a baseline run, and those turn rows into ties by construction.

`parallel-smoke` is the short one with a real agent (a few minutes): three tiny independent modules, so a run still goes through every mechanism — a parallel stage by subagents, a verifier round, the report — and graders of `type: audit` check what `audit.mjs` says about it (steps confirmed, an independent closing round, no repeated entries, DONE accepted).

```bash
node evals/run.mjs parallel-smoke --agent agy  # Antigravity, ~5 min
node evals/run.mjs parallel-smoke --arms with  # Claude Code
node evals/run.mjs
node evals/run.mjs --runs 3 --model auto
node evals/run.mjs <case> --agent agy    # Antigravity (with-skill only — it cannot unload an installed skill)
```

Read it plainly (details: [`evals/RESULTS-claude-code.md`](evals/RESULTS-claude-code.md)):

- **Triggering was the hidden variable.** Up to 1.3.0 the with-skill arm almost never used the skill on these prompts (0 of 8 runs created a run), so earlier "with vs without" rows were baseline vs baseline. With the current description it is used in every run.
- **Where it changes the outcome:** an edge case the request only hints at. A malformed line with an unclosed quote (`folha-report-buried-requirements`) is handled in 8 of 9 runs with the skill and 0 of 11 without — the rule that every case named in the request gets its own check, with a nasty variant.
- **Where it does not:** when the rules are all written down (`cart-rules-buried-override`, `ts-consignado-simulator`) or the task is a document (`mcu-comparison-document`), a current model gets them right alone; the skill costs 4–10× the time and 4–9× the money for the same score.
- **What it adds beyond outcome graders:** a budget that actually stops the run, state another session picks up, a record of what was verified, shortcuts that show up in the report, sessions that do not collide.
- **Not shown by any eval here:** multi-hour runs, context compaction mid-run, work spread over days, weaker models. Until those are measured, treat the skill as guarantees for unattended work plus a better net for hidden edge cases — not a general quality gain.

---

## Works well with

- [`smart-plan-review`](https://github.com/marcuspmd/smart-plan-review) — review the plan before the run starts.
- [`smart-code-review`](https://github.com/marcuspmd/smart-code-review) — add it to `always_criteria` to review the diff before "done".

---

## License

MIT © Marcus Paulo
