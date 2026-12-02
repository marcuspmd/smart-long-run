# Configuration and tuning

[← README](../README.md) · [How a run works](how-it-works.md) · [Commands](commands.md) · [Dashboard](dashboard.md)

## Set up a project

In the agent: `/smart-long-run init`. It surveys the project, asks about language, mode, commands, agent, review skills, budget, git, hooks, subagents at once, verification rounds and context size, then writes `.ai/long-run.yml` and the memory file. If a config is already there, it shows it and asks before replacing it. Protocol: [`references/init-workflow.md`](../references/init-workflow.md).

Without a project config, a run uses the defaults (and your global config, if any), and the agent tells you init was not done.

The script behind it, without the agent's survey:

```bash
bash scripts/init.sh             # interactive
bash scripts/init.sh --defaults  # no questions
```

## Common adjustments

Edit `.ai/long-run.yml` (project) or `~/.ai/long-run.yml` (global; the project wins).

| I want to… | Set |
|---|---|
| Answers and state files in another language | `language: "en"` |
| A different budget | `limits.max_duration: "2h"`, `limits.max_tokens: "5M"` (`none` = no limit) |
| More or fewer subagents at once | `limits.max_parallel_agents: 6` (`init` writes 4) |
| Cheaper or stronger subagents | `models.explore` · `mechanical` · `implement` · `complex` · `verifier` |
| Send sequential steps to subagents earlier or later | `limits.handoff_context: 100k` (`none` = off) |
| Let the main session run tests without `quiet.mjs` | `limits.quiet_commands: false` |
| Always require tests, lint, build | `commands.test` · `lint` · `typecheck` · `build` |
| Add a criterion to every run | `always_criteria: ["…"]` |
| Run a review during the run | `hooks.post_plan`, `hooks.post_verification` |
| Protect other files from silent edits | `integrity.protected_paths: ["…"]` |
| Keep run state out of git | `state.versioned: false` |
| More or fewer verification rounds | `limits.max_verification_rounds` (`init` writes 10) |
| Show context % in the dashboard | `context_window: 200000` |

Every key and its default: [`references/config-guide.md`](../references/config-guide.md).

## Full example

```yaml
language: "pt-BR"
mode: "auto" # auto | lean | full
environment: "antigravity" # auto | claude-code | antigravity | gemini-cli | codex | other
adapters: { goal: "auto", grill_me: "auto" } # auto: the skill's own protocol + the stop hook

limits:
  max_verification_rounds: 10 # without a config: 5
  max_failures_per_criterion: 3
  max_hook_continues: 30 # forced continuations without progress
  max_hook_continues_total: 200 # forced continuations per run
  max_duration: "4h" # default budget, confirmed at the gate; "none" = no limit
  max_tokens: "10M"
  max_parallel_agents: 4 # without a config: 2
  handoff_context: 150k # main-session context above which steps go to subagents
  quiet_commands: true # tests and builds only through quiet.mjs

context_window: 200000 # optional: the model's window, for the dashboard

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

Global defaults go in `~/.ai/long-run.yml`. See [`references/config-guide.md`](../references/config-guide.md).

## What each setting does

### General

| Key | What it does |
|---|---|
| `language` | language of the state files, report and answers |
| `mode` | how much ceremony a run has. `lean`: for work that fits one session, with one verification round unless something fails. `full`: for work that spans sessions or has milestones. `auto`: `lean`, unless the agent sees the work will not fit one session (the number of criteria does not decide it). Both keep the same files, plan and verification |
| `environment` | which agent runs the skill; sets default models, hook format and how usage is read. A detected agent wins over this value |
| `adapters.goal` · `adapters.grill_me` | `auto` or `skill`: the skill's own protocol. `native`: the agent's own command (it does not replace verification) |

### `limits`

| Key | What it does |
|---|---|
| `max_verification_rounds` | full verification rounds before the run ends `BLOCKED` |
| `max_failures_per_criterion` | failures on one criterion before the agent must change approach |
| `max_hook_continues` | times the stop hook pushes the agent on without progress before giving up |
| `max_hook_continues_total` | the same, for the whole run, with or without progress |
| `max_duration` | active time budget per run (idle gaps do not count); `none` = no limit |
| `max_tokens` | token budget: input not cached, output and cache writes; `none` = no limit |
| `budget_warn_at` | share of the budget at which the agent stops starting new stages (`0.8` = 80%) |
| `max_parallel_agents` | subagents at once; lowered to 1 when the machine is loaded |
| `handoff_context` | past this main-session context, each step goes to a subagent; `none` = off |
| `quiet_commands` | tests, builds and lint must run through `quiet.mjs`, which keeps long output in a file |
| `followup_window` | how long after a run ends a new session is still told about it (default `24h`) |

### Context size

| Key | What it does |
|---|---|
| `context_window` | size of the model's context, used by the dashboard to show used and free. It changes no behavior. Leave it out to read it from the agent. A number, or one per model: `{ opus: 1000000, default: 200000 }` |

### `models`

The model of each kind of subagent. `inherit` = same as the main session.

| Key | Used for |
|---|---|
| `explore` | searching and reading, no edits |
| `mechanical` | renames, boilerplate, running a command |
| `implement` | writing against a clear spec |
| `complex` | architecture, hard bugs, retry after a change of approach |
| `verifier` | the independent check; do not make it weaker than who did the work |

### Verification and integrity

| Key | What it does |
|---|---|
| `verification.independent_verifier` | a subagent that did not do the work checks it; `false` allows a self-check |
| `verification.reread_request` | rereads your request sentence by sentence before finishing |
| `verification.command_timeout` | seconds each criterion command may take |
| `integrity.protected_paths` | files that must not change silently after you approve; empty = common test folders |

### Criteria and reviews

| Key | What it does |
|---|---|
| `commands.test` · `lint` · `typecheck` · `build` | become "nothing broken" criteria in every run; empty = not used |
| `commands.step_check` | empty. A quick check `plan.mjs done` runs before recording a step, e.g. `ruff format --check {files}` (`{files}` = the step's files); a failure refuses the step. The command must accept every file it may get |
| `models.<environment>.<class>` | the model for one agent (an `antigravity:` block under `models:`); wins over `models.<class>`, whose names count only for the agent they belong to |
| `always_criteria` | your own criteria, added to every run |
| `hooks.*` | a skill or shell command run at a point of the run: `post_grill_me`, `post_contract`, `post_plan`, `pre_execution`, `post_execution`, `post_verification`, `on_change_of_approach`, `on_decision` |

### State, git, memory and evidence

| Key | What it does |
|---|---|
| `state.dir` | folder of the runs (`.longrun`) |
| `state.per_run_dir` | one folder per run, so runs do not collide |
| `state.versioned` | `true`: run files can be committed; `false`: they go to `.gitignore` |
| `state.archive` | keeps the previous run when the same name starts again |
| `git.commit_per_milestone` | a small commit per milestone, only with your permission |
| `memory.file` | where learnings are kept |
| `memory.auto_update` | `true`: writes learnings at the end; `false`: only suggests them |
| `evidence.collect` | keeps screenshots and reports written by e2e commands (default `true`) |
| `evidence.dirs` · `evidence.max_files` | extra folders to look in · files kept per run (default 20) |

## Project memory (`.ai/long-run-memory.md`)

What one run learns, the next one knows: how to run the tests (and which services they need), conventions, decisions you made at a gate, pitfalls that cost a rework cycle, and a one-line history of every run.

```bash
bash scripts/read-memory.sh
bash scripts/write-memory.sh -s "Known Pitfalls" -e "TS 7 rejects moduleResolution Node10; use NodeNext"
bash scripts/manage-memory.sh --stats | --compact | --remove "text" | --replace "old" --with "new"
```

See [`references/memory-guide.md`](../references/memory-guide.md).

## Hooks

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

In Claude Code, Codex and Antigravity a PreToolUse guard (`edit-guard.mjs`) also keeps the main session from writing the files of steps that run in parallel: those go to subagents. While the run is `IN_PROGRESS` with open criteria, the session that owns it cannot end its turn — it is told to re-read `STATE.md` and continue. `DONE` is refused while criteria are open or the integrity check has findings; over budget, the agent is told to pause the run cleanly and is then let go. It never touches a session that does not own a run, and gives up after 30 forced continuations without progress or 200 in all. See [`references/environments.md`](../references/environments.md).

Lifecycle hooks that call review skills (`smart-plan-review`, `smart-code-review`), the companion-skills manager and the decision-log helper are optional extras: [`references/optional.md`](../references/optional.md).

After updating the skill, run `install-hook.sh` again and start a new session. `node scripts/env.mjs` warns about missing hooks.

## Per agent

Differences between Claude Code, Gemini CLI, Antigravity and Codex: [`references/environments.md`](../references/environments.md).
