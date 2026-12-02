# Agent-guided init (`/smart-long-run init`)

Triggered by "/smart-long-run init", "set up long run for this project", "configure smart-long-run". Do not just run the script blindly — survey, ask the calibration questions, then write tailored files. A config already exists → say so, show the main values (`bash {baseDir}/scripts/load-config.sh`) and ask whether to reconfigure (`--force`) before going on.

## Step 1 — Survey (no questions yet)

- `bash {baseDir}/scripts/init.sh --detect` → detected test/lint/typecheck/build commands and the environment. Check them: open `package.json` / `composer.json` / `pyproject.toml` / `Makefile` / CI files (`.github/workflows/*`) — CI usually has the real commands and the services they need (database, docker compose, env vars).
- `node {baseDir}/scripts/env.mjs` → which agent is running and what it offers (subagents, question tool, stop hook installed or not, usage source, default budget).
- `bash {baseDir}/scripts/skills.sh status` → whether the companion skills smart-code-review and smart-plan-review are installed (project or global) and initialized in this project (`.ai/review.yml`, `.ai/plan-review.yml`). That decides question 5.
- Note the stack, whether it is a git repo, whether `.longrun/` is already in `.gitignore`, other `.ai/` files, `CLAUDE.md` / `GEMINI.md` / `AGENTS.md`, and anything that hints at conventions (docs/adr, CONTRIBUTING.md).
- Memory Run History, if a memory already exists: what similar runs cost → the budget suggestion.

## Step 2 — Ask (three rounds of ≤ 4, recommended option first)

Present what you found in two or three lines, then ask with the structured question tool `env.mjs` names (Claude Code `AskUserQuestion`, Antigravity `ask_question`, Codex `request_user_input`; none → numbered options in the chat). Skip a question whose answer the survey already settled beyond doubt, and say so.

**Round 1 — how the runs work**

1. **Language** for reports and state files: the user's language (recommended) / pt-BR / en.
2. **Mode**: auto (recommended — lean unless the work spans sessions) / always lean / always full.
3. **Commands**: confirm the detected ones, or correct them (and the services they need — these go to memory).
4. **Agent**: the detected one (recommended) / Claude Code / Antigravity / Gemini CLI / Codex / other. It sets the default `models.*` (Claude Code haiku/sonnet/opus, Gemini CLI flash-lite/flash/pro, Antigravity inherit/pro, Codex and other inherit), the stop hook format and the usage reader.

**Round 2 — guard rails and integrations**

5. **Review skills and hooks**: `smart-plan-review` after `/grill-me` and the plan + `smart-code-review` after verification. Ask according to `skills.sh status`:
   - one or both **not installed** → install them (this project / every project with `--global`) and initialize them here, with review hooks (recommended) / no review hooks.
   - installed but **not initialized** here → initialize them here, with review hooks (recommended) / review hooks without init / none.
   - installed and initialized → review hooks (recommended) / none.
6. **Default budget per run**: 4h + 10M tokens (recommended without history) / a value from the Run History / a custom time and/or token limit / no limit. The gate of every run still confirms or changes it. Where `env.mjs` says usage is wall clock only, just the time limit can be enforced — say so.
7. **Run state in git**: commit `.longrun/` (recommended for teams — an auditable trail) / keep it local (added to `.gitignore`).
8. **Continuity and commands** (multiSelect, per environment):
   - Claude Code: stop hook for this project (personal) / stop hook shared with the team / install the `/long-run` and `/grill-me` slash commands / none now.
   - Gemini CLI: stop hook for this project / install the `/long-run` and `/grill-me` slash commands / none now.
   - Antigravity: stop hook for this project / not now (no command files there: plain words).
   - Codex: stop hook for this project (needs a trusted project) / stop hook for every project (`--user`) / not now (no command files: `$smart-long-run` or plain words).
   - Other agents: nothing to ask.

**Round 3 — limits and context**

9. **Subagents at once**: 4 (recommended) / 2 (weak machine or tight rate limit) / another.
10. **Verification rounds** before BLOCKED: 10 (recommended) / 5 / another.
11. **Context window** of the model: read it from the agent (recommended) / 200k / 1M. Set it where the dashboard cannot know it (Claude Code without the status line, Gemini CLI).
12. **Hand steps to subagents** when the main session's context passes: 150k (recommended) / 100k / off.

Optional, only if the user brings it up or the survey shows a clear need: extra `always_criteria` ("no new TODO without a ticket"), `memory.auto_update: false`.

## Step 3 — Write

1. One command with every answer:
   ```bash
   bash {baseDir}/scripts/init.sh --defaults --language <lang> --mode <auto|lean|full> --env <claude-code|antigravity|gemini-cli|codex|other> \
     --hooks <review|none> [--companions <install|init|skip>] [--budget-time 3h|none] [--budget-tokens 5M|none] [--max-agents 4] [--max-rounds 10] [--handoff-context 150k|none] [--context-window 200k|1M] [--unversioned] [--criterion "..."]... [--no-auto-memory] [--force]
   ```
   `--companions install` installs the missing companion skills (`npx skills add marcuspmd/<name>`) and runs each one's `init.sh --defaults` here; `init` only initializes the installed ones. For a global install run `bash {baseDir}/scripts/skills.sh install --global` before init.sh and pass `--companions init`. A failed install never undoes the config — say so and give the `skills.sh` command to retry. Each companion keeps its own agent-guided init (`/smart-code-review init`, `/smart-plan-review init`) for tailored rules: offer it in the closing message.
   It writes `.ai/long-run.yml` (detected commands, models for the agent, hooks, budget, versioning), adds the state dir to `.gitignore` when unversioned, and creates or re-seeds `.ai/long-run-memory.md`. Edit the YAML only for what the flags do not cover: corrected commands, `limits.quiet_commands`, a model the user wants changed.
2. Add to memory what the survey established (`write-memory.sh`): Project Commands with the services they need, Conventions & Constraints the user confirmed. Do not invent conventions — in a bare folder with no manifest, an empty memory is the expected result.
3. Question 8: `bash {baseDir}/scripts/install-hook.sh --env <env> [--shared]` and/or `bash {baseDir}/scripts/install-commands.sh --env <env>`.
4. Check: `node {baseDir}/scripts/env.mjs` must print no WARNING; `bash {baseDir}/scripts/load-config.sh` shows the file.

## Step 4 — Close

One short message: what was written (config, memory, `.gitignore`, hook, commands, companion skills installed / initialized), and how to use it — "say _toca sozinho até ficar pronto_ (or `/long-run <task>`, `/smart-long-run <task>`) and I'll run it end to end; `/grill-me <task>` to align on the design first; `/smart-long-run status` shows where a run stands". If hooks, commands or companion skills were installed, mention that a restart (or `/hooks`) may be needed. Later updates: `/smart-long-run upgrade` (`bash {baseDir}/scripts/skills.sh upgrade`).
