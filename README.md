# smart-long-run

Hand a big task to your AI agent and get it back **done and verified**, not "probably done".

For **Claude Code, Gemini CLI, Antigravity and Codex**. Works for features, migrations, bug hunts, documents and more.

![Dashboard of a run: phases, progress, plan and criteria](docs/images/dashboard-overview.png)

## What it does

1. Turns your request into a **contract**: requirements and done criteria, each with how to check it. You approve it once.
2. Plans the work and runs it, with **subagents in parallel** where the pieces are independent.
3. **Verifies**: runs the commands, then an independent verifier checks the criteria. Failures are reworked.
4. Ends with a report: `DONE`, `PARTIAL`, `BLOCKED` or `PAUSED`, with evidence.

Along the way:

- **Holds the agent** until the run has a final status.
- **Stops at the budget** (default 4h and 10M tokens), resumable.
- **Shows shortcuts**: edited tests, added skips, criteria marked done that never ran.
- **Survives** dropped sessions and compaction, because the state is in files.

## Install

```bash
npx skills add marcuspmd/smart-long-run       # this project
npx skills add marcuspmd/smart-long-run -g    # every project
```

Needs `bash` and Node.js 18+. No `npm install`.

## Set up your project (init)

In the agent, once per project:

```
/smart-long-run init
```

In agents without that command, ask: "set up long run for this project". It reads your project, asks a few questions (language, test and build commands, budget, subagents, context size, review skills, hooks) and writes:

- `.ai/long-run.yml`: the configuration
- `.ai/long-run-memory.md`: what runs learn about the project
- the hooks and slash commands you accept

Then start a new agent session. Without the hooks nothing holds the agent on the run.

You can skip init: a run then uses the defaults, and the agent tells you init was not done.

Without the agent: `bash .claude/skills/smart-long-run/scripts/init.sh`, then `install-hook.sh` from the same folder. Adjust the path if the skill is installed elsewhere.

## Use

```
/long-run add discount coupons to the checkout
toca sozinho até ficar pronto: <task>
continua de onde parou
```

`/long-run` needs `install-commands.sh`; plain words always work. Answer the one question round (scope and budget), then leave it running.

## Follow it

Type `/smart-long-run dashboard` in Claude Code, or:

```bash
node .claude/skills/smart-long-run/scripts/dashboard.mjs --open &
```

You can also write a note there if you forgot something; the agent gets it without being interrupted.

Or from any MCP client: `bash scripts/install-mcp.sh` registers a server that shows each run as a task, takes notes and asks the gate questions as a form ([MCP server](docs/mcp.md)).

![Agents tab: the main session and its subagents](docs/images/dashboard-agents.png)

Everything a run writes is in `.longrun/<slug>/`; start with `REPORT.md`.

## When to use it

| Use it | Skip it |
|---|---|
| The task takes hours or several sessions | A quick question or a one-file edit |
| You will walk away and need to trust "done" | You will review every step |
| Spending needs a ceiling | There is no objective way to say "done" |
| Someone has to audit the work | Speed or cost matters more than assurance |

**It does not make the model smarter.** In the [evals](docs/evals.md), small clear tasks got the same result without it, 4–10× faster and cheaper. It helps with unattended work and with edge cases a request only hints at.

Saying "toca sozinho", "vou sair" or `/long-run` triggers it even on a small task.

## Documentation

| | |
|---|---|
| [How a run works](docs/how-it-works.md) | phases, state files, verification, parallel work, budget |
| [Commands](docs/commands.md) | everything you or the agent can run |
| [Configuration and tuning](docs/configuration.md) | `.ai/long-run.yml`, hooks, memory |
| [Dashboard](docs/dashboard.md) | what each tab shows |
| [MCP server](docs/mcp.md) | runs as tasks, notes and the gate as a form, for any MCP client |
| [Architecture](docs/architecture.md) | how the pieces fit |
| [Tests and evals](docs/evals.md) | how it is tested and what was measured |

## Works well with

- [`smart-plan-review`](https://github.com/marcuspmd/smart-plan-review): review the plan before the run starts.
- [`smart-code-review`](https://github.com/marcuspmd/smart-code-review): review the diff before "done".

## License

MIT © Marcus Paulo
