# Agent-guided init (`/smart-long-run init`)

Triggered by "/smart-long-run init", "set up long run for this project", "configure smart-long-run". Do not just run the script blindly — survey, ask a few calibration questions, then write tailored files.

## Step 1 — Survey (no questions yet)

- Run `bash {baseDir}/scripts/init.sh --detect` to see the detected test/lint/typecheck/build commands. Check them: open `package.json` / `composer.json` / `pyproject.toml` / `Makefile` / CI files (`.github/workflows/*`) — CI usually has the real commands and the services they need.
- Note the stack, whether it is a git repo, existing `.ai/` files (smart-code-review / smart-plan-review), `CLAUDE.md`, and anything that hints at conventions (docs/adr, CONTRIBUTING.md).

## Step 2 — Ask (one round, ≤ 4 questions, recommended option first)

Present what you found in two lines, then ask with `AskUserQuestion` when available:

1. **Language** for reports and state files (pt-BR / en).
2. **Mode**: auto (recommended) / always lean / always full.
3. **Commands**: confirm or correct the detected ones (and services they need).
4. **Stop hook** (Claude Code only): install for this project (personal), shared with the team, or not now.

Optional free-text: team rules that should be done criteria in every run (`always_criteria`), whether `.longrun/` should be versioned, a default time/token budget per run (`limits.max_duration` / `max_tokens` — the gate still confirms it), and whether the default models per task class fit (`models.*`: haiku for exploration/mechanical work, sonnet to implement, opus for complex work and the verifier). On a small machine, lower `limits.max_parallel_agents` to 1.

## Step 3 — Write

1. `bash {baseDir}/scripts/init.sh --defaults --language <lang> --mode <auto|lean|full> [--no-auto-memory]` → `.ai/long-run.yml` with detected commands, and an (empty or seeded) `.ai/long-run-memory.md`. Edit the YAML only for what the flags do not cover: corrected commands, `always_criteria`, `state.versioned`, budget defaults, `models.*`, `limits.max_parallel_agents`.
2. Add to memory what the survey established (`write-memory.sh`): Project Commands with the services they need, Conventions & Constraints the user confirmed. Do not invent conventions — in a bare folder with no manifest, an empty memory is the expected result.
3. If `state.versioned: false`, add the state dir to `.gitignore`.
4. If the user chose the hook: `bash {baseDir}/scripts/install-hook.sh [--shared]`.

## Step 4 — Close

One short message: what was written, and how to use it — "say *toca sozinho até ficar pronto* (or `/smart-long-run <task>`) and I'll run it end to end; `/smart-long-run status` shows where a run stands".
