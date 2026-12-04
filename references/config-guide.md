# Configuration guide

Configuration lets a team set limits, project commands and extra done criteria once, instead of repeating them in every request.

## File locations

1. **Project**: `.ai/long-run.yml` (or `.yaml`)
2. **Global**: `~/.ai/long-run.yml` (or `.yaml`)

`bash {baseDir}/scripts/load-config.sh` prints both with labeled headers. Merge rules (applied by the agent):

- **Scalars and nested keys** (`language`, `mode`, `environment`, `adapters.*`, `limits.*`, `models.*`, `verification.*`, `integrity.*`, `commands.*`, `state.*`, `git.*`, `memory.*`): project wins, key by key.
- **Lists** (`always_criteria`): additive — global first, then project, deduplicated.

No config → defaults below. Create one with `/smart-long-run init` (agent-guided, see `init-workflow.md`) or `bash scripts/init.sh`.

## Schema

```yaml
# .ai/long-run.yml

# Language of state files, reports and messages. Default: the user's language.
language: "pt-BR"

# auto  → lean unless the work clearly will not fit in one session or has milestones to verify/commit
#         separately (the number of criteria does not decide it); new-run.sh defaults to lean
# lean  → every file, PLAN.md in stages (plan.mjs draft); one verification round unless something fails
# full  → same files, for work spanning sessions; commits per stage (if enabled); new-run.sh defaults to full
mode: "auto"

# Agent running the skill — decides the default models, the stop hook format and the usage reader.
# auto → detected by scripts/env.mjs (Claude Code, Antigravity, Gemini CLI, Codex).
# Used only when no agent is detected from the process (CLAUDECODE, ANTIGRAVITY_CONVERSATION_ID, …);
# $LONGRUN_ENV overrides everything for one session.
environment: "claude-code"        # auto | claude-code | antigravity | gemini-cli | codex | other

# Goal mode and /grill-me: auto / skill → the skill's own protocol (references/goal.md, grill-me.md)
# plus the stop hook · native → the agent's own command (references/optional.md)
adapters:
  goal: "auto"
  grill_me: "auto"

limits:
  max_verification_rounds: 10     # init writes 10 (without a config: 5); full verification rounds before status BLOCKED
  max_failures_per_criterion: 3   # same-criterion failures before a forced change of approach
  max_hook_continues: 30          # stop hook: forced continuations without progress before it gives up
  max_hook_continues_total: 200   # stop hook: forced continuations per run, progress or not
  max_duration: "3h"              # default active-time budget per run; "none" = no limit; "" or missing = 4h (the gate confirms or changes it)
  max_tokens: "5M"                # default token budget: uncached input + output + cache writes; "none" / 0 = no limit; "" or missing = 10M
  budget_warn_at: 0.8             # fraction of a budget that switches the run to wrap-up
  max_parallel_agents: 4          # init writes 4 (without a config: 2); subagents at once; scripts/resources.mjs lowers it to 1 under load

# Context window per model, for the dashboard's "context used / free". Without it the window comes from
# the agent when it records one (Codex), the Claude Code status line (scripts/install-statusline.sh — the
# only place Claude Code reports it), or where the session itself compacted; otherwise the dashboard shows
# the context in use, its peak, the compactions and this model's past compaction points, without a %.
# A number, or {<part of the model id> | antigravity | gemini: tokens, default: tokens}. It wins over the rest.
# context_window:
#   opus: 1000000
#   default: 200000

# Model per kind of delegated task, passed as the subagent's `model` ("inherit" = same as the main session)
# Values must exist in the environment: Claude Code haiku | sonnet | opus | fable ·
# Gemini CLI flash-lite | flash | pro · Antigravity inherit | pro (its flash aliases run its newest generation,
# which can be stronger than the session's model) · Codex inherit (or a model id Codex lists).
# scripts/env.mjs warns on a mismatch and uses this agent's defaults instead of another agent's names.
# models.<environment>.<class> (e.g. an antigravity: block under models:) sets one agent and wins.
# commands.step_check: quick check `plan.mjs done` runs ("{files}" = the step's files); a failure refuses the step.
models:
  explore: "haiku"                # read-only search, summarizing docs/logs
  mechanical: "haiku"             # renames, formatting, boilerplate, run a command and report
  implement: "sonnet"             # coding / writing against a clear spec
  complex: "opus"                 # architecture, hard debugging, the retry after a change of approach
  verifier: "opus"                # independent verifier — never weaker than what did the work

verification:
  independent_verifier: true      # spawn a verifier subagent when available (else adversarial self-check with --deviation); false allows self-check
  reread_request: true            # final sentence-by-sentence pass over REQUEST.md against the result
  command_timeout: 900            # seconds per command run by scripts/verify.mjs

# Mechanical checks (scripts/guard.mjs, references/state-files.md "Integrity")
integrity:
  protected_paths: []             # globs of files that must not change silently after the gate;
                                  # empty = common test locations (**/*.test.*, **/tests/**, …)

# Project commands → become "Nothing broken" criteria in every run. Empty = not applicable.
commands:
  test: "composer test"
  lint: "vendor/bin/pint --test"
  typecheck: "vendor/bin/phpstan analyse"
  build: ""

# Extra criteria added to every run, verbatim
always_criteria:
  - "No new TODO/FIXME without a ticket reference"
  - "Migrations have a working down()"

state:
  dir: ".longrun"                 # base state folder (relative to the project root)
  per_run_dir: true               # true → each run gets .longrun/<slug> so parallel agents don't conflict
  versioned: true                 # false → add it to .gitignore at the first run
  archive: true                   # finished runs move to <dir>/archive/ when a new run starts

# Optional lifecycle hooks (references/optional.md): a skill name (the agent invokes it) or a shell
# command (run from the project root). Not the stop hook — that one is installed by install-hook.sh.
hooks:
  post_grill_me: ""   # skill or command executed after /grill-me to validate the plan/contract
  post_contract: ""                   # skill or command after contract gate
  post_plan: ""       # skill or command after plan creation
  pre_execution: ""                   # check/command before execution loop
  post_execution: ""                  # command after execution loop
  post_verification: "" # skill or command before the final verifier round
  on_change_of_approach: ""           # hook when 3 failures trigger approach change
  on_decision: ""                     # hook when a key decision is recorded

git:
  commit_per_milestone: false     # true → one small commit per milestone (needs permission to commit)

memory:
  file: ".ai/long-run-memory.md"
  auto_update: true               # write durable learnings at the end of each run (false → only suggest them)
```

## Defaults (no config)

| Key | Default |
|---|---|
| `language` | the user's language |
| `mode` | `auto` |
| `environment` | `auto` (detected; init writes the concrete one) |
| `adapters.goal` / `adapters.grill_me` | `auto` (the skill's protocol) |
| `limits.max_verification_rounds` | 5 (`init` writes 10) |
| `limits.max_failures_per_criterion` | 3 |
| `limits.max_hook_continues` / `max_hook_continues_total` | 30 / 200 |
| `limits.max_duration` / `max_tokens` | `4h` / `10M` (`none` = no limit) |
| `limits.budget_warn_at` | 0.8 |
| `limits.max_parallel_agents` | 2 (`init` writes 4) |
| `limits.handoff_context` | `150k` — above it `plan.mjs start` hands a step that runs alone to a subagent; `--by main` needs `--deviation` (`none` = off) |
| `limits.quiet_commands` | `true` — the guard denies the main session a test/build/lint outside `quiet.mjs` |
| `limits.no_polling` | `true` — the guard denies the main session a `for`/`while`/`until` loop that sleeps: run it in the background and wait for the notification |
| `usage.cost_weights.input` / `cache_write` / `cache_write_1h` / `cache_read` / `output` | per model by default (cache read 0.025× Fable, 0.05× Opus/Sonnet 5.5, 0.1× others; write 1.25×, 2× for 1-hour; output 5×) — a key set here replaces that weight for every model in the report's "Relative cost" and "Cache misses" |
| `models.explore` / `mechanical` / `implement` / `complex` / `verifier` | by environment — Claude Code: haiku / haiku / sonnet / opus / match · Gemini CLI: flash-lite / flash-lite / flash / pro / match · Antigravity: inherit / inherit / inherit / pro / pro · Codex, other: inherit |
| `verification.independent_verifier` | true |
| `verification.reread_request` | true |
| `verification.command_timeout` | 900 (seconds) |
| `verification.cache` | `true` — `verify.mjs` reuses a pass on identical files (git HEAD + diff + untracked); never for `repeat:`, `--fresh` or a regular round's verifier |
| `integrity.protected_paths` | `[]` → the default test globs |
| `commands.*` | detected from the project at the contract phase |
| `always_criteria` | `[]` |
| `state.dir` / `per_run_dir` / `versioned` / `archive` | `.longrun` / true / true / true |
| `hooks.*` | `""` (any skill name or shell command) |
| `git.commit_per_milestone` | false |
| `memory.file` / `auto_update` | `.ai/long-run-memory.md` / true |

Budget formats, what each model class covers and the parallelism rules: `budget-and-models.md`.

**Upgrading from 1.2.** A config written by an older `init` has `max_duration: ""` and `max_tokens: 0`. The empty duration now means "the default" (4h), while `0` still means "no token limit" — `node scripts/env.mjs` prints the budget a new run would get. Set both explicitly to what you want.
