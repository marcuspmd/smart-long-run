# Commands

[← README](../README.md) · [How a run works](how-it-works.md) · [Configuration](configuration.md) · [Dashboard](dashboard.md)

`scripts/…` is relative to where the skill is installed (for a project install, `.claude/skills/smart-long-run/`). Run them from your project's root. `[dir]` is the run folder; without it, the run of the current session.

## What you type to the agent

| Say or type | What happens |
|---|---|
| `/long-run <task>` · "toca sozinho até ficar pronto" · "run this to completion" | new unattended run |
| `/grill-me [task]` | interview on requirements before the work |
| "continua de onde parou" | resume a run |
| `/smart-long-run init` · `status` · `upgrade` | set up · show status · update the skills |
| `/smart-long-run compare "<request>"` | same request with and without the skill (Claude Code) |
| `/smart-long-run dashboard` · `/long-run-dashboard` | open the dashboard (Claude Code) |
| `/smart-long-run footprint` · `/long-run-footprint` | what every request carries before any work |

`/long-run` and `/grill-me` come from `install-commands.sh` (Claude Code, Gemini CLI). In Codex use `$smart-long-run …`; elsewhere, plain words.

## Setup

| Command | Does |
|---|---|
| `bash scripts/init.sh [--defaults] [--global]` | write the config and memory file |
| `bash scripts/install-hook.sh [--env …] [--shared \| --user] [--uninstall \| --print]` | install the hooks |
| `bash scripts/install-commands.sh [--env …] [--user] [--uninstall]` | install the slash commands |
| `bash scripts/install-mcp.sh [--env …] [--print \| --uninstall]` | register the MCP server ([MCP server](mcp.md)) |
| `bash scripts/install-statusline.sh [--user] [--uninstall]` | status line with context use (Claude Code) |
| `node scripts/env.mjs [--json]` | detected agent, hooks, models, budget, warnings |
| `bash scripts/load-config.sh` | print the effective config files |
| `node scripts/boot.mjs` | phase 0 in one call: config without comments, memory, `env.mjs` |

## Follow a run

| Command | Does |
|---|---|
| `node scripts/dashboard.mjs [dir] [--open] [--port N] &` | live dashboard on `127.0.0.1:4777` |
| `node scripts/status.mjs [dir] [--all] [--json]` | summary of one run or all of them |
| `node scripts/plan.mjs` | progress, current stage, next step |
| `node scripts/usage.mjs [--check \| --markdown \| --doctor]` | time, tokens, budget |
| `node scripts/activity.mjs [dir]` | what each agent did |
| `node scripts/inbox.mjs [dir] add "<note>" \| list \| cancel n2` | notes to a run in progress |
| `node scripts/audit.mjs [dir] [--all]` | check a run against the skill's rules, read-only |
| `node scripts/footprint.mjs [disable …]` | fixed context cost and how to cut it |

## Used by the agent during a run

You rarely call these yourself.

| Command | Does |
|---|---|
| `bash scripts/new-run.sh <slug> [--lean \| --full]` | create a run |
| `node scripts/session.mjs attach \| show \| whoami` | which session owns a run |
| `node scripts/plan.mjs draft \| start \| brief \| done \| fail \| report` | plan and steps; `done … --verify --next` runs the step's criteria and starts what is ready in the same call, `--note` adds a LOG line |
| `node scripts/waves.mjs [--stages]` | what can run now and in parallel |
| `node scripts/resources.mjs` | how much parallelism the machine takes |
| `node scripts/quiet.mjs [dir] -- <command>` | run with long output kept in a file |
| `node scripts/verify.mjs [D1 …] [--lint] [--fresh]` | run the command criteria and record them; a pass on unchanged files is reused unless `--fresh` |
| `node scripts/verifier-model.mjs [D1 …]` | the verifier's model for these criteria (`models.verifier: match`) |
| `node scripts/verification.mjs scope \| record \| list \| show` | independent verifier rounds |
| `node scripts/evidence.mjs attach \| list \| refresh \| standalone` | screenshots and files |
| `node scripts/guard.mjs scope <state_dir> <paths…> [--from <rev>]` | exit 1 when a file changed since the seal falls outside the allowed prefixes/globs; files that already existed at the seal and are unchanged are ignored. Notes the commits made after the seal (sha7 + author), since they count as changes; `--from <rev>` compares from another revision (a bad rev or a value starting with `-`: refused) |
| `node scripts/procs.mjs <state_dir> start [--name x] -- <cmd>` | start a background process detached; output in `<state_dir>/tmp/procs/<name>.log`, registered in `procs.json`, LOG entry. The stop hook holds a final status (DONE/PARTIAL/BLOCKED/PAUSED) while a registered process is alive; `REPORT.md` lists live ones |
| `node scripts/procs.mjs <state_dir> list \| stop [pid… \| --all]` | list the live registered processes · stop some or all. `stop` sends SIGTERM, waits up to 3 s, then SIGKILL; a process is marked stopped only when dead (exit 1 otherwise); a dir that is not a run is refused. A `start` whose process identity (`ps lstart`) could not be read warns "identity not verified" |
| `node scripts/guard.mjs seal \| check \| ack <id…> --reason "…"` | contract integrity; `ack --all-protected --reason "…"` acknowledges every not-yet-acknowledged `protected:` finding in one LOG entry |
| `node scripts/report.mjs [--force \| --stdout]` | write `REPORT.md` |
| `node scripts/log.mjs "<title>" ["<line>" …]` | add a diary entry |
| `node scripts/telemetry.mjs <dir> --decision "…" --rationale "…"` | record a decision |
| `node scripts/hook.mjs list \| run \| done \| skip` | lifecycle hooks |
| `node scripts/compare.mjs "<request>" [--test CMD]` | with/without comparison |
| `bash scripts/read-memory.sh` · `write-memory.sh` · `manage-memory.sh` | project memory |

Each script documents its options in the header of its file.
