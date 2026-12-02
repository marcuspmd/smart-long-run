# Dashboard

[← README](../README.md) · [How a run works](how-it-works.md) · [Commands](commands.md) · [Configuration](configuration.md)

![Overview: plan, criteria and notes to the agent](images/dashboard-overview.png)

```bash
node scripts/dashboard.mjs --open &      # http://127.0.0.1:4777/ — every run of the project, live
```

In Claude Code, type `/smart-long-run dashboard` (or `/long-run-dashboard`, from `install-commands.sh`): the prompt hook (`install-hook.sh`) opens the dashboard that is already serving the project, or starts one in the background, and blocks the prompt — no model call, nothing added to the conversation. Typed while a run is working, it is handled like any queued message. Without the hook, `/long-run-dashboard` asks the agent to run `scripts/open-dashboard.mjs` and nothing else.

One page instead of opening `STATE.md`, `DONE.md`, `LOG.md` and `evidence.jsonl` by hand, refreshed as the files and the agents' transcripts change:

- **Overview:** phase stepper with time and tokens per phase, in progress / next step, **progress %** (steps done), budget bars, integrity, the **plan** (each stage marked parallel ⇉ or sequential →, its steps with who ran them and what each delivered) and the criteria board. Each criterion shows its `verify.mjs` result, the verdict of the latest verifier round, its history across rounds and where it stands in the schedule (`waits for D3` / `ready` / `next batch`). An `[x]` the verifier rejected is flagged.
- **Feed:** switch between everything and only the AI's messages and thoughts (when the agent records them); click a line ending in ▸ to read it whole.
- **Run selector:** start date and time, run, status; newest first.
- **Agents:** the main session (one card per session when the run was resumed, each with its own model and tokens) and every subagent (the verifier included, with its model), each with a live feed of its commands, file reads and edits, messages and spawns, read from the transcripts by `activity.mjs`. Each card shows how long the agent ran and its **context**: in use now, peak, free, a curve of every request with the compactions marked, and a table of all agents. The window comes from `context_window` in the config, the agent itself (Codex), the Claude Code status line (`scripts/install-statusline.sh`, offered by `init.sh` — Claude Code reports the window nowhere else) or where the session compacted; `context-window.mjs` also learns where each model compacted before on this machine (Claude Code, Antigravity), shown as a hint.
- **Timeline:** the diary, every `verify.mjs` run (with the output tail), verification rounds, spawns and user messages, filterable and searchable.
- **Verification:** criteria × rounds matrix, plus each verifier answer in full.
- **Evidence:** a timeline of screenshots, recordings and e2e HTML reports, newest first and dated, each tagged with its criterion (click to enlarge, ← →), then every `verify.mjs` run. `verify.mjs` keeps what an e2e command writes (Playwright `test-results/` and `playwright-report/`, Cypress `screenshots/` and `videos/`…); browser screenshots go in with `evidence.mjs attach <state_dir> D17 shot.png --caption "…"`.
- **Report:** `REPORT.md` as a page — a hero with the status and the numbers, the **How to run it** runbook as numbered steps with a copy button on every command (install, migrations, start, URLs, test accounts, tests), the visual evidence, then the full report; download the `.md`, copy it, or print to PDF.
- **Contract** (REQUEST, SPEC, PLAN, REPORT and the integrity findings).

- **Notes to the agent** (Overview): forgot something after the run left? Write it and click **Apply**. The agent gets it at its next tool call (Claude Code, Codex: `inbox-hook.mjs`) or at its next `plan.mjs start`/`done` (every agent), and subagents get it in their briefs. A note is extra context, never a contract change. One that contradicts an approved criterion is logged and goes to the report as a follow-up. A note written while the run waits for you or is paused is delivered when it continues. Until the agent receives it, it can be cancelled. Every note shows in `LOG.md` and in the report's "Notes from the user" section (`scripts/inbox.mjs`, `inbox.jsonl`).

The only thing the dashboard writes is these notes. It listens on 127.0.0.1 only, and a write must come from its own page: same origin, a token the server puts in the page, and a JSON body. `--snapshot` prints the same data as JSON.

## Agents tab

![Agents: each session and subagent with its context and activity](images/dashboard-agents.png)

The images show a demo run with made-up data.
