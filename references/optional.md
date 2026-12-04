# Optional extras

None of this is part of the core flow in `SKILL.md`. Use it when the project's config asks for it or the user does.

## Lifecycle hooks (`hooks.*` in `.ai/long-run.yml`)

Hand a moment of the run to another skill or to a shell command — typically a plan review before execution and a code review before the report. This is **not** the stop hook that keeps the agent going (`stop-hook.mjs`, see `environments.md`).

| Key | When to trigger it |
|---|---|
| `post_grill_me` | right after `/grill-me`, before the gate closes |
| `post_contract` | after the gate |
| `post_plan` | after `PLAN.md` is written |
| `pre_execution` / `post_execution` | around the execution loop |
| `post_verification` | after `verify.mjs` and the early rounds, **before the final verifier round** (`verification.mjs scope` reminds you while it has not run): each blocking finding fixed gets a new criterion with a regression test, which that round judges |
| `on_change_of_approach` | when 3 failures force a new approach |
| `on_decision` | when a key decision is recorded |

```bash
node {baseDir}/scripts/hook.mjs list                      # what is configured (nothing → skip all of this)
node {baseDir}/scripts/hook.mjs run post_plan <state_dir> # at that moment of the run
```

- The value is a **skill name** (no spaces or shell characters, e.g. `smart-plan-review`): the script answers `invoke_skill` and names the skill's `SKILL.md` wherever it is installed (`.claude/skills`, `.agents/skills`, `~/.claude/skills`, …) — run that skill now (if your skill tool does not list it, read that file and follow it) and fold its findings into `SPEC.md` / `PLAN.md` / the code before going on. Then record it: `hook.mjs done <hook> <state_dir> --evidence "what it found and what changed"`. Running the hook only hands the skill over: until `done` (or `skip --reason`, a logged deviation, when it truly cannot run here) the hook is pending — `plan.mjs start` refuses the first step while `post_plan` is pending, and `verification.mjs scope` keeps asking for `post_verification`.
- The value is a **command** (has a space, a path separator, or ends in `.sh` / `.py` / `.js` / `.mjs`): it runs from the project root with `LONGRUN_RUN` (and, as before, `LONGRUN_DIR`) = the state dir, `LONGRUN_SLUG` and `HOOK_NAME` set; a non-zero exit is reported, not fatal.
- Every trigger is appended to `LOG.md`.
- `env.mjs` (phase 0) prints a WARNING when a configured hook (any of `post_*`, `pre_execution`, `on_*`) names a skill that is not installed: install it or clear the key, or the hook will have nothing to run.

`init.sh --hooks review` sets `post_grill_me` / `post_plan` to `smart-plan-review` and `post_verification` to `smart-code-review`.

## Companion skills (`scripts/skills.sh`)

[`smart-plan-review`](https://github.com/marcuspmd/smart-plan-review) and [`smart-code-review`](https://github.com/marcuspmd/smart-code-review) are separate skills the hooks above can call.

```bash
bash {baseDir}/scripts/skills.sh status                 # installed? initialized in this project?
bash {baseDir}/scripts/skills.sh install [--global]     # install the missing ones, then init them here
bash {baseDir}/scripts/skills.sh init                   # only initialize the installed ones here
bash {baseDir}/scripts/skills.sh upgrade                # update smart-long-run and the installed companions
```

"/smart-long-run upgrade", "atualiza as skills" → `skills.sh upgrade`, then `skills.sh status`; offer `skills.sh install` for a missing one and tell the user to restart the session.

## Decision log helper (`scripts/telemetry.mjs`)

`LOG.md` is the run's only diary; writing an entry by hand is always fine. The helper gives decisions one consistent shape, which makes them easy to list afterwards:

```bash
node {baseDir}/scripts/telemetry.mjs <state_dir> --event gate_decision --decision "Approved with a 3h budget" --rationale "User accepted" [--evidence "…"]
node {baseDir}/scripts/telemetry.mjs <state_dir> --decisions      # every decision recorded, with its why
```

```markdown
## 2026-11-26 10:15 — DECISION [gate_decision]: Approved with a 3h budget
Rationale: User accepted
```

Worth using for the decisions someone will ask about later: contract trade-offs at the gate, a change of approach, overruling or accepting the verifier. There is no separate telemetry file — up to 1.2 a `telemetry.jsonl` duplicated the log; existing ones are simply no longer written.

## Native goal commands (`adapters.goal: native`)

By default goal mode is the skill's own protocol plus the stop hook, in every agent. Set `adapters.goal: native` (or `adapters.grill_me: native`) only when the user wants the agent's own command to drive the session instead. Know what you give up: Claude Code's built-in `/goal <condition>` asks a small model, after each turn, whether the condition holds **judging only from the conversation** — it does not open `DONE.md`, run a verify command or look at the diff. It can be combined with a run (the user types `/goal` with a condition such as "`status.mjs` printed a final status"), but it does not replace verification, the integrity check or the budget.
