# smart-long-run

Hand a big task to your AI agent and get it back **done and verified** — not "probably done".

`smart-long-run` turns a request into a verifiable contract (requirements + done criteria), works on it test-first for as long as it takes, has an **independent verifier** check every criterion with evidence, reworks until everything passes (or stops with a clear BLOCKED report), and keeps all state in files so the work survives context compaction, dropped sessions and a different agent picking it up tomorrow.

Works for any kind of task: features, migrations, bug hunts, research documents, spreadsheets, 3D models.

---

## Why it exists

On long tasks, agents fail in four predictable ways:

| Failure | What the skill does |
|---|---|
| Declares "done" too early | Done = every criterion in `DONE.md` has evidence, confirmed by an independent verifier that re-runs everything |
| Loses the thread when the context fills or the session drops | All state lives in `.longrun/` (`STATE.md` is the resume pointer); resuming re-verifies what was green |
| "Makes it pass" by loosening tests | Weakening, skipping or mocking the thing under test is explicitly not rework; approved criteria can only be changed by the user |
| Keeps retrying a failed approach | 3 failures on one criterion force a logged change of approach; a global round limit ends in an honest BLOCKED report |
| Spends without anyone watching | Time and tokens are logged per phase, model and subagent; optional time/token budgets: wrap-up at 80%, a clean, resumable PAUSED at 100% |
| Uses the most expensive model for everything | Each delegated task is classified (explore, mechanical, implement, complex, verifier) and gets its model from config — flash-lite for searches, pro for the hard parts — and every spawn is logged |
| Freezes the machine | At most N subagents at once (lowered under load by `resources.mjs`), heavy commands one at a time, no leftover background processes |

Plus: requirements are extracted **sentence by sentence** from the verbatim request, so the one buried in the middle of a long message ("oh, and it must exit with code 2 if the totals don't match") is not lost.

---

## Install

```bash
# Project-level
npx skills add marcuspmd/smart-long-run

# Global (every project)
npx skills add marcuspmd/smart-long-run -g
```

Or copy this folder to `.claude/skills/smart-long-run/` (project) or `~/.claude/skills/smart-long-run/` (global).

The review hooks use two companion skills, [`smart-code-review`](https://github.com/marcuspmd/smart-code-review) and [`smart-plan-review`](https://github.com/marcuspmd/smart-plan-review). `init` offers to install the missing ones and to initialize them in the project; or do it yourself:

```bash
bash scripts/skills.sh status      # installed? initialized in this project?
bash scripts/skills.sh install     # install the missing ones (--global for every project), then init them here
bash scripts/skills.sh upgrade     # update smart-long-run and the installed companions (or: /smart-long-run upgrade)
```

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
/goal <task>               # run unattended until fully achieved
/grill-me [task]           # interactive interview to align on design decisions and edge cases
/smart-long-run <task>     # run autonomous task with smart-long-run contract
/smart-long-run init       # agent-guided project setup
/smart-long-run status     # where the current run stands
```

`/goal` and `/grill-me` work in every agent. **Antigravity** has them natively and the skill calls them. Everywhere else the skill brings its own: [`references/goal.md`](references/goal.md) and [`references/grill-me.md`](references/grill-me.md). `bash scripts/install-commands.sh` installs them as slash commands in **Claude Code** (`.claude/commands/`) and **Gemini CLI** (`.gemini/commands/`). Elsewhere, ask in plain words ("goal: …", "grill me on …"). `node scripts/env.mjs` shows what applies to the agent you are in:

```
environment: claude-code  (CLAUDECODE / CLAUDE_CODE_* set)
/goal:       skill — follow references/goal.md (smart-long-run's own /goal) — also available as /goal (.claude/commands/goal.md)
/grill-me:   skill — follow references/grill-me.md (smart-long-run's own /grill-me)
subagents:   Agent tool — pass `model` from models.* (haiku | sonnet | opus | fable); inherit = omit it
questions:   AskUserQuestion (≤ 4 per call, recommended option first)
continuity:  Stop hook installed — keeps the run going while IN_PROGRESS
models:      explore → haiku · mechanical → haiku · implement → sonnet · complex → opus · verifier → opus
```

---

## Quick setup

```bash
bash scripts/init.sh             # interactive: language, mode, agent, review skills + hooks, budget, git, commands
bash scripts/init.sh --defaults --env claude-code --hooks review --companions install --budget-time 3h --unversioned   # no questions
bash scripts/install-hook.sh     # Claude Code: Stop hook that keeps the run going until done (optional)
bash scripts/install-commands.sh # Claude Code / Gemini CLI: /goal and /grill-me slash commands (optional)
```

---

## What happens in a run

```
0. Load config + memory · resume?
1. Contract: REQUEST (verbatim) → SPEC (R1…) → DONE (D1…, each with how to verify)  →  one gate with the user
2. Plan by milestones (risk first, test-first)
3. Execution loop (STATE.md updated before/after each step)
4. Independent verification (subagent, or adversarial self-check) + final re-read of the request
5. Rework with root-cause hypotheses · change of approach after 3 failures · BLOCKED after 5 rounds
6. Report (DONE | PARTIAL | BLOCKED | PAUSED) · usage table · durable learnings → project memory · run archived on the next start
   (after every step: budget check — 80% → wrap up, 100% → PAUSED)
```

If you are away ("vou sair"), it does not stall at the gate: it records its assumptions, marks its criteria as *provisional*, and puts both at the top of the report for you to review.

### State folder & Parallel Agents

Runs are isolated in their own folders under `.longrun/<slug>/` by default (`state.per_run_dir: true`), so **multiple agents can run concurrently without collision**:

```
.longrun/
├── current          # points to the active/latest run slug
├── <slug>/          # dedicated artifacts for this specific run
│   ├── REQUEST.md   # the request, verbatim
│   ├── SPEC.md      # requirements, out of scope, assumptions
│   ├── DONE.md      # - [x] D1 (R1) — ... | verify: npm test | attempts: 1
│   ├── PLAN.md      # milestones (full mode)
│   ├── LOG.md       # attempts, failures, root causes, approach changes
│   ├── STATE.md     # phase · status · next step  ← resume pointer
│   ├── REPORT.md    # final report (with the Usage block)
│   ├── usage.json   # sessions + phase snapshots (written by usage.mjs)
│   ├── telemetry.jsonl # structured decisions, rationales and evidence
│   └── archive/     # previous iterations of this slug
└── other-task/      # running concurrently without interference!
```

```bash
node scripts/status.mjs                 # shows current active run
node scripts/status.mjs .longrun/<slug> # inspect specific run
node scripts/status.mjs --all           # lists all concurrent runs
node scripts/telemetry.mjs --decisions  # shows every decision made and why
```

### Lifecycle & Interoperability Hooks

Configure hooks in `.ai/long-run.yml` to trigger skills or validation scripts at key moments (`init.sh --hooks review` sets the first three):
- **`post_grill_me`** / **`post_plan`**: runs a skill (e.g. `smart-plan-review`) to validate the contract / plan.
- **`post_verification`**: runs `smart-code-review` after independent verification.
- `post_contract`, `pre_execution`, `post_execution`, `on_change_of_approach`, `on_decision`: any skill or shell command (commands run from the project root).

Every hook trigger and every decision is recorded in `telemetry.jsonl` by `scripts/telemetry.mjs`. That needs no configuration.

### Usage and budget

```bash
node scripts/usage.mjs --check      # budget: WARN — active 2h31/3h (84%) · tokens 1.9M/5M (38%) → wrap up: ...
node scripts/usage.mjs --markdown   # ## Usage — totals, per phase, per model, per subagent (goes into REPORT.md)
node scripts/resources.mjs          # machine: 10 CPUs · load(1m) 7.0 (70% per CPU) · free memory 30%
                                      # parallel: 1 (lowered from 2: load 7.0 on 10 CPUs) · heavy: ok
```

Tokens = input + output + cache writes of the main session and every subagent, read from the Claude Code transcripts (cache reads are shown but not counted). Time = active time, ignoring idle gaps over 15 min. Set a budget at the gate ("com limite de 3h", "no máximo 2M tokens") or as a default in config. When it runs out the run is **PAUSED** — report written, state clean — and "continua de onde parou" resumes it with a new budget. See [`references/budget-and-models.md`](references/budget-and-models.md).

---

## Configuration (`.ai/long-run.yml`)

```yaml
language: "pt-BR"
mode: "auto"                      # auto | lean | full
environment: "claude-code"        # auto | claude-code | antigravity | gemini-cli | other
adapters: { goal: "auto", grill_me: "auto" }   # auto: native in Antigravity, the skill's own elsewhere

limits:
  max_verification_rounds: 5
  max_failures_per_criterion: 3
  max_hook_continues: 30
  max_duration: ""                # e.g. "3h" — default budget, confirmed at the gate
  max_tokens: 0                   # e.g. "5M"
  max_parallel_agents: 2

models:                           # model per delegated task (init writes the defaults for the agent)
  explore: "haiku"                # Antigravity / Gemini CLI: flash-lite
  mechanical: "haiku"             #                           flash-lite
  implement: "sonnet"             #                           flash
  complex: "opus"                 #                           pro
  verifier: "opus"                #                           pro

verification:
  independent_verifier: true
  reread_request: true

commands:                         # become "nothing broken" criteria in every run
  test: "composer test"
  lint: "vendor/bin/pint --test"
  typecheck: "vendor/bin/phpstan analyse"
  build: ""

always_criteria:
  - "smart-code-review returns no blocking findings"

hooks:
  post_grill_me: "smart-plan-review"  # skill or command to run after /grill-me
  post_plan: "smart-plan-review"
  post_verification: "smart-code-review"

state:   { dir: ".longrun", per_run_dir: true, versioned: true, archive: true }
git:     { commit_per_milestone: false }
memory:  { file: ".ai/long-run-memory.md", auto_update: true }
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

## Claude Code Stop hook

```bash
bash scripts/install-hook.sh            # .claude/settings.local.json (personal)
bash scripts/install-hook.sh --shared   # .claude/settings.json (team)
bash scripts/install-hook.sh --user     # ~/.claude/settings.json (all projects)
bash scripts/install-hook.sh --uninstall
```

While a run is `IN_PROGRESS` with open criteria, Claude cannot end its turn — it is told to re-read `STATE.md` and continue. It never blocks without a run, when the run is DONE/PARTIAL/BLOCKED/PAUSED/WAITING_USER, or after 30 forced continuations without progress. Over budget, it makes Claude pause the run cleanly and then lets it stop. See [`references/environments.md`](references/environments.md).

---

## Evals

Script tests (Node.js built-in test runner, no dependencies): `node --test tests/*.test.mjs`.

`evals/` holds the test cases used to develop the skill (TypeScript payroll-loan library, MCU comparison document, payroll CSV report with buried requirements, resuming a half-done task with a hidden regression, fixing a parser without touching its tests). With Claude Code ≥ 2.1.269:

```bash
claude plugin eval . --allow-tools Write,Edit,Bash --scaffold
```

In development runs, the skill matched the baseline on the basics and won on edge-case robustness (a malformed line that swallowed valid rows), numerical consistency and an auditable trail, at roughly 1.2–1.9× the time. Use it for tasks where being right matters more than being fast.

---

## Works well with

- [`smart-plan-review`](https://github.com/marcuspmd/smart-plan-review) — review the plan before the run starts.
- [`smart-code-review`](https://github.com/marcuspmd/smart-code-review) — add it to `always_criteria` to review the diff before "done".

---

## License

MIT © Marcus Paulo
