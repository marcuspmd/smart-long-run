---
name: smart-long-run
description: Runs a long, autonomous task end to end until it is verifiably done — a requirements + done-criteria contract agreed up front, test-first execution, independent verification with evidence, rework until every criterion passes, resumable state in .longrun/, optional time/token budgets, a model per delegated task, per-project config (.ai/long-run.yml) and memory. Works in Claude Code, Antigravity, Gemini CLI and other agents. Use when the user wants the agent to work alone until it is finished — "/goal", "toca sozinho", "roda até ficar pronto", "só para quando estiver done", "keep going until the tests pass", "run this to completion", "com limite de 3 horas" — or hands over a big task (feature, migration, research, document) expecting the checked result; when a .longrun/ folder exists or the user says "continua de onde parou"; for "/grill-me" requirement interviews; and for "/smart-long-run init", "/smart-long-run status" or "/smart-long-run upgrade". Not for quick questions or one-step edits.
license: MIT
metadata:
  version: "1.2.0"
  author: "Marcus Paulo"
  repository: "https://github.com/marcuspmd/smart-long-run"
---

# Smart Long Run

Turns a request into a **verifiable contract** and then works on it — for as long as it takes — until every done criterion has evidence that it passed, or until it is clear the work is blocked, in which case it stops and says exactly why.

The problem it solves: on long tasks a model tends to (a) declare "done" too early, (b) lose the thread when the context fills up or the session drops, (c) "make it pass" by relaxing the criterion instead of fixing the problem, and (d) keep retrying an approach that already failed. Every part of the flow below targets one of these four. And because nobody is watching, a run must also account for what it spends and not drown the machine — see "Budget, models and machine load".

It works for any kind of task — code, research, documents, spreadsheets, 3D modeling, infrastructure. Where the text says "test", read "objective check": in code it is an automated test; in a document it can be "each requirement R1–R6 has a section that meets it", checked by a verifier; in a 3D part, "dimension X = 12 mm ± 0.2 read from the model".

Respond and write the state files in the configured `language` (default: the user's language).

> **Path note**: `{baseDir}` is this skill's install path. From inside the skill directory, `./scripts/...` and `./references/...` work directly.

## How to invoke

| The user says | What happens |
|---|---|
| "/goal <task>", "toca sozinho até ficar pronto", "run this to completion", "keep going until the tests pass", a big task with "vou sair" | New run in **goal mode** — `references/goal.md` (native `/goal` in Antigravity, the skill's own protocol elsewhere), then phases 1–6 |
| "/grill-me [task]", "me questione sobre os requisitos", "interview me on the plan" | Phase 1 as an interview — `references/grill-me.md` (native `/grill-me` in Antigravity, the skill's own protocol elsewhere) |
| "continua de onde parou", "resume the run", or a `.longrun/` folder exists | Resume: phase 0 |
| "/smart-long-run init", "set up long run for this project" | Agent-guided setup — `references/init-workflow.md` |
| "/smart-long-run upgrade", "atualiza as skills", "update the skills" | `bash {baseDir}/scripts/skills.sh upgrade` — updates smart-long-run and the installed smart-code-review / smart-plan-review; then `skills.sh status`, and offer `skills.sh install` for a missing one. Tell the user to restart the session |
| "/smart-long-run status", "where is the run?" | `node {baseDir}/scripts/status.mjs` and a two-line summary |
| "how much did it spend?", "quanto gastou?" | `node {baseDir}/scripts/usage.mjs` — time and tokens by phase, model and subagent |
| "remember that…", "forget the rule about…", "clean up long-run memory" | `scripts/manage-memory.sh` — `references/memory-guide.md` |
| "install the long-run hook" | `scripts/install-hook.sh` — `references/environments.md` |
| "install /goal and /grill-me", "add the slash commands" | `scripts/install-commands.sh` (Claude Code, Gemini CLI; Antigravity has them natively) |

**`/goal` and `/grill-me` work in every environment.** `node {baseDir}/scripts/env.mjs` says, for the agent running the skill, whether to call the native command (Antigravity) or follow the skill's own protocol (`references/goal.md`, `references/grill-me.md`) — same result. Config `adapters.goal` / `adapters.grill_me` (`auto | native | skill`) overrides it.

## Overview

```
0. Load config + memory · resume?
1. Contract (REQUEST + SPEC + DONE + budget)  →  GATE with the user
2. Plan  →  3. Execution loop  →  4. Independent verification
   →  (failed?) 5. Rework → back to 3/4
6. Report (DONE | PARTIAL | BLOCKED | PAUSED) · usage · memory update · archive
   (after every step: usage.mjs --check — over budget → PAUSED)
```

The **only mandatory gate with the user is at the end of phase 1.** After it Claude works alone: it does not ask permission to continue, does not stop midway to show progress (unless asked), and does not ask what it can decide. The exception is an irreversible decision that could reasonably go either way (deleting data, publishing, spending money, touching production): prepare everything, describe the decision, and stop.

## Right-sizing — the rigor is fixed, the ceremony is not

What never changes: requirements extracted from the request, verifiable criteria, evidence-based verification before saying "done", and an honest final status. What scales with the task (config `mode`) is the amount of paperwork:

- **Lean** — the default under `mode: auto`: `REQUEST.md`, `SPEC.md`, `DONE.md`, `STATE.md`, `LOG.md` (`new-run.sh` default, or `--lean`). No `PLAN.md` (the task list is enough). One verification round; another only if something fails. The number of criteria does not decide the mode — a one-session task with 10 criteria is still lean.
- **Full** — under `mode: auto`, only when the work clearly will not fit in one session, or has milestones that must be verified and committed separately (migrations, multi-module features, multi-day research): adds `PLAN.md` by milestones and commits per milestone when enabled (`new-run.sh --full`; `mode: full` makes it the default).

`STATE.md` records the mode (`mode: lean|full`), so a resuming agent knows which files to expect.

**Proportional tests.** Each criterion needs enough evidence to convince a skeptical reviewer — the normal cases, the edges the requirement mentions or implies, and the expected errors. In a small library that rarely exceeds a few dozen tests. Hundreds of generated cases cost writing, run and reading time without making "done" more trustworthy; use property tests only when the rule really is a property ("final balance is always zero").

## State files — `.longrun/<slug>/` (isolated per run)

State lives in files, not in the conversation. Each run is created in its own dedicated directory — **`.longrun/<slug>/`** by default (`state.per_run_dir: true`), with `.longrun/current` pointing to the latest run. This ensures **multiple agents can run in parallel in the same repository without colliding** on state files.

`REQUEST.md` (verbatim request) · `SPEC.md` (requirements R1…, out of scope, assumptions) · `DONE.md` (criteria D1… with how to verify, status, attempts) · `PLAN.md` (milestones) · `LOG.md` (append-only diary) · `STATE.md` (resume pointer and budget) · `REPORT.md` (final) · `usage.json` (written by `usage.mjs`) · `telemetry.jsonl` (structured decisions, rationales and evidence).

Create them with `bash {baseDir}/scripts/new-run.sh <slug> [--lean|--full] [--per-run]` (without a flag it follows config `mode`: `full` → full, `auto`/`lean` → lean) (it archives a finished previous run of that slug and refuses to overwrite an unfinished one). Formats and examples: `references/state-files.md` — keep the structure exact, `scripts/status.mjs` and the Stop hook parse it. Run `node {baseDir}/scripts/status.mjs --all` to list all concurrent and past runs.

**Golden rule:** update `STATE.md` *before* starting a long step and *after* finishing it, then run `node {baseDir}/scripts/usage.mjs <state_dir> --check`. If the session dies midway, the next one knows what was in progress; the check keeps the usage log and tells you whether the budget allows the next step.

## Telemetry and decision rationales

Whenever a key decision is made (contract tradeoffs, architecture choices, changes of approach, verifier verdicts), log **what** was decided and **why** (rationale and evidence) so that telemetry is fully preserved:
```bash
node {baseDir}/scripts/telemetry.mjs <state_dir> --event decision --decision "..." --rationale "..." [--evidence "..."]
```
This writes to `<state_dir>/telemetry.jsonl` and appends an entry to `LOG.md`. Anyone inspecting the run (or post-mortem tools) can see exactly why decision X or Y was made.

## Budget, models and machine load

Details, formats and examples: `references/budget-and-models.md`.

- **Usage log.** `usage.mjs` measures active time and tokens (input + output + cache writes; cache reads shown apart) of the main session and every subagent, from the Claude Code transcripts. Each check logs phase changes and budget alerts in `LOG.md`; the report gets the full table (by phase, model, subagent). Outside Claude Code: time only.
- **Budget (optional).** `budget_time` / `budget_tokens` in `STATE.md`, default from config, confirmed at the gate. `--check` says `OK`, `WARN` (≥ 80%) or `EXCEEDED`. **WARN → wrap up**: finish the current task, start no new milestone, verify what exists, prepare the report. **EXCEEDED → pause** at the next clean point: `status: PAUSED`, `stop_reason: time_limit|token_limit`, precise "Next step", REPORT with status PAUSED. Checks run between steps, so a run can overshoot by about one step.
- **Model per task.** Before every subagent spawn, classify it — `explore`, `mechanical`, `implement`, `complex`, `verifier` — and pass `model` explicitly from `models.*` — init writes the defaults for the agent in use: Claude Code haiku / haiku / sonnet / opus / opus; Antigravity and Gemini CLI flash-lite / flash-lite / flash / pro / pro; other agents `inherit`. `env.mjs` shows the exact value to pass and warns when `models.*` do not match the environment (e.g. Gemini aliases in Claude Code — the spawn would fail). Log it: `spawn (explore → haiku): <task>`. Escalate one level when a result comes back wrong or shallow; `complex` after a change of approach; the verifier is never weaker than what did the work. Do not delegate tiny things.
- **Spawning subagents.** Claude Code: the Agent tool with `model` (`inherit` = omit it). Antigravity: `invoke_subagent`:
  - `TypeName`: `"self"` (inherits full tools, edits code, runs commands) or `"research"` (read-only search and codebase inspection).
  - `Role`: 2-5 word job title (e.g. `'Codebase Explorer'`, `'Feature Implementer'`, `'Independent Verifier'`).
  - `Model`: Map from `models.*` config (`flash-lite` → `"flash_lite"`, `flash` → `"flash"`, `pro` → `"pro"`, `inherit` → `"inherit"`).
  - `Prompt`: Actionable prompt with concrete file paths and criteria.
  - Subagents run asynchronously in the background; the system notifies reactively upon completion (no busy polling).
- **Machine load.** Before a parallel batch run `node {baseDir}/scripts/resources.mjs`; never more than its `parallel: N` subagents at once (default cap `limits.max_parallel_agents: 2`; wait for a completion before launching another). Heavy commands — full suite, build, docker, e2e, installs — one at a time and never alongside a subagent that may run one. Cap test-runner workers, no watchers, and stop every background process you started.

## Phase 0 — Load context, then resume or start

1. `bash {baseDir}/scripts/load-config.sh`, `bash {baseDir}/scripts/read-memory.sh` and `node {baseDir}/scripts/env.mjs` (which agent this is, and what to use here for /goal, /grill-me, subagents, questions and models — act on any WARNING it prints). Apply the config (limits and budget defaults, models, mode, commands, always_criteria, state dir). From memory: Project Commands feed the "Nothing broken" criteria, Conventions become constraints, Standing Decisions are already-confirmed assumptions (do not ask them again), Known Pitfalls become plan risks.
2. **A state folder with an unfinished run exists → resume.** Read `STATE.md`, then `DONE.md`, the tail of `LOG.md`, and `PLAN.md`; run `node {baseDir}/scripts/status.mjs`. Before continuing, **re-verify the criteria already marked `[x]`** — re-run their methods. Between sessions the world changes (someone edited a file, a dependency updated, a merge undid something); an `[x]` says it passed *then*, not now. Anything that fails again becomes `[!]`, goes in the LOG as a regression (evidence + root-cause hypothesis) and is handled before the next step. Then continue from "Next step" without redoing what is green, and without redoing the contract. **A `PAUSED` run** (budget reached) needs a new budget first: confirm it with the user (default: another window of the same size), then set `status: IN_PROGRESS`, `stop_reason: none`, `budget_since: <now>` and the new limits.
3. **Otherwise → new run.** Do the reconnaissance first — read the relevant code, attached files, what is in the folder, the project's conventions and commands. Good questions come after looking; blind questions waste the only gate. Then `new-run.sh <slug>`.

## Phase 1 — Contract and gate

Paste the request, verbatim, into `REQUEST.md`. Then write `SPEC.md` and `DONE.md`.

**Extract requirements sentence by sentence.** Long, conversational requests hide requirements among other things ("oh, and if the total doesn't match it has to warn"; "accept a file argument or stdin"). Go through `REQUEST.md` one sentence at a time and decide for each: requirement, assumption, or just context. Look at the attached files too — they often demand things the text never mentions (negatives in parentheses, quoted separators, BOM). A forgotten buried requirement is the most common failure of long tasks, and the most expensive, because it only shows up when the user comes back.

**Requirements (SPEC)** describe *what*, not *how*. Number them (R1, R2…) so plan, tests and criteria can point to them. List what is **out of scope** explicitly — it is what keeps hours of solo work from bloating. List the **assumptions** you made.

**Done criteria (DONE)** are the heart of the skill. Each one must be:
- **Verifiable by someone who did not do the work.** "Clean code" fails; "`npm run lint` exits 0" passes. "Complete document" fails; "each of R1–R5 has its own section with at least one cited source" passes.
- **Linked to requirements** (D3 → R2, R4).
- **Accompanied by its verification method**: the command, the file to open, the measurement to read, the check to make.

Always add the "Nothing broken" criteria that apply: the project commands from config/memory (test, lint, typecheck, build), every `always_criteria` entry, and "no file outside the scope changed without a log entry". If verify methods need a variable or a service (a non-default interpreter, a database), define it once under `## Environment` in `SPEC.md` and reference it from the criteria.

**Interactive alignment with `/grill-me`:**
When the request has architectural decisions, multiple valid technical paths, ambiguous edge cases, or tradeoffs, **recommend `/grill-me`** (or run it when the user asks) before locking the contract. It replaces the plain gate below with an interview — probe failure modes and boundaries, settle data models, signatures, error handling and performance, challenge assumptions before they become rework — and distills the answers into `SPEC.md` and approved criteria in `DONE.md`. In Antigravity call the native `/grill-me`; elsewhere follow `references/grill-me.md` (`env.mjs` decides).

**Post-grill-me & Lifecycle hooks (`hooks.post_grill_me`):**
Right after `/grill-me` (or upon finalizing the contract), trigger the post-grill-me hook:
```bash
node {baseDir}/scripts/hook.mjs run post_grill_me <state_dir>
```
- **Run validation skills:** If configured to a skill (e.g. `smart-plan-review`), **invoke that skill immediately** to review and stress-test the plan, requirements coverage, and edge cases before execution starts. If the reviewer suggests adjustments, refine `SPEC.md` and `PLAN.md`.
- **Telemetry logging:** Record every design decision and trade-off in `<state_dir>/telemetry.jsonl` via `scripts/telemetry.mjs` so the full decision rationale is preserved.

**The gate.** Present to the user, at once: a summary of the contract (requirements, out of scope, done criteria) and **every** question that would change the work — with the structured question tool `env.mjs` names (Claude Code `AskUserQuestion`, Antigravity `ask_question`) (up to 4 per call, each with options, recommended first). One round; a second only for questions that depend on answers to the first. Also ask, when relevant: the **time/token budget** (config default, or a value suggested from the memory Run History of similar runs; "no limit" is a valid answer), installing dependencies, committing, where to deliver, and (Claude Code, multi-hour task, hook not installed) whether to install the Stop hook. Record the approval in `STATE.md` (`gate: approved`, `budget_time`, `budget_tokens`) and `LOG.md`. For overnight or unattended runs, use goal mode (`references/goal.md`): native `/goal` in Antigravity, the Stop hook in Claude Code, the protocol alone elsewhere.

**User not present** ("vou sair", scheduled session, unanswered question): do not stall. Take the most reasonable reading, write the choices as assumptions in `SPEC.md` marked `(assumed, no gate)`, mark your criteria `(provisional)`, set `gate: assumed`, and go straight on to the plan/execution (the `phase` field is informative — skip values that do not apply). The final report puts these assumptions at the top for review.

**Approved vs. provisional criteria.** A criterion the user approved at the gate is contract: only the user changes it. A criterion you wrote without a gate is **provisional** (`(provisional)` in DONE.md) — your best translation of the request, possibly badly worded. If during the work you find that a provisional criterion misdescribes its own requirement (e.g. "the last installment differs by a few cents", when the math shows it reaches whole reais on long terms), fix its text, log `criterion corrected: before / after / why (evidence)`, and list the correction in the report next to the assumptions. The test for a legitimate correction: does the new criterion still demand everything the *request* demands? If the change only serves to make the current work pass, it is not a correction — it is loosening.

## Phase 2 — Plan

Write `PLAN.md` (full mode): milestones small enough to verify in isolation, each task pointing at the requirements it serves. For code, order by risk: first what could invalidate the approach (unknown integration, performance, data format), then the rest. Set the test strategy here — in code, test first (red → green) whenever the task allows, because a test written afterwards tends to confirm what the code does instead of what the requirement asks.

**Post-plan hook (`hooks.post_plan`):**
If configured, run `node {baseDir}/scripts/hook.mjs run post_plan <state_dir>`. If set to a skill (e.g. `smart-plan-review`), invoke that skill to review the plan before starting the execution loop.

Mirror the milestones in the interface task list (`TaskCreate`/`TaskUpdate`) when there is one — that is how the user follows along without opening files. Without one, `STATE.md` is enough.

## Phase 3 — Execution loop

For each task:
1. Mark in `STATE.md` what you are about to do.
2. Do it. In code: failing test → implementation → passing test → refactor.
3. Run that task's local checks (module tests, lint on the file, re-reading the section).
4. Tick the task in `PLAN.md`; log one or two lines in `LOG.md` with what was done and any non-obvious decision.
5. In a git repo with `git.commit_per_milestone` and permission: one small commit per milestone — your restore point if a rework goes wrong.

Discipline during the loop:
- **Scope:** found something necessary that is not in SPEC? Indispensable for the done criteria → do it and log it as a deviation. Merely "nice to have" → add it under "Out-of-scope ideas" in `SPEC.md` and do not do it.
- **Context:** on big tasks, delegate broad exploration or independent subtasks to subagents (when available via `invoke_subagent` or your environment's delegation tool) and keep only the conclusions. The main context is for deciding, not for storing file dumps. Every spawn follows "Model per task" and "Machine load" above.
- **Budget:** at `WARN`, stop opening new work; at `EXCEEDED`, pause (see above) — never skip verification of what is finished to squeeze in one more task.
- **Visible progress:** update the task list; do not narrate each step in the chat.

## Phase 4 — Independent verification

When every task is done, verify **all** criteria in `DONE.md`, not only the ones you touched last.

1. Run every verification method yourself and record the evidence (command output, file excerpt, measurement) in `DONE.md` next to the criterion.
2. Then **call an independent verifier** (`verification.independent_verifier`): a subagent that did not watch the work, spawned via `invoke_subagent` (Antigravity: `invoke_subagent(TypeName="self", Role="Independent Verifier", Model=models.verifier, Prompt=...)`) with `model: models.verifier`, with the prompt in `references/verifier.md`. It gets `REQUEST.md`, `SPEC.md`, `DONE.md` and access to the artifacts, judges every criterion with its own evidence, and checks whether anything the user asked for has no requirement. The reason: whoever did the work tends to see what they meant to do, not what they did.
3. No subagents available: do the adversarial self-check described in that same file — re-run commands from scratch (never trust earlier output), open the final files instead of remembering them, and in documents check the summary's superlatives ("the only…", "the cheapest…") first.
4. Finally (`verification.reread_request`), re-read `REQUEST.md` one last time, sentence by sentence, against the delivered result (not against SPEC). It is your last safety net for a buried requirement that slipped past phase 1.

Mark each criterion `[x]` passed with evidence or `[!]` failed, and add one line per round under "Independent verification" in `DONE.md`, saying whether it was a subagent verifier or a self-check (format in the template). If the verifier disagrees with you, the stricter view wins until you have investigated. All `[x]` → phase 6 with status DONE.

**Post-verification hook (`hooks.post_verification`):**
If configured, run `node {baseDir}/scripts/hook.mjs run post_verification <state_dir>`. If set to a skill (e.g. `smart-code-review`), execute that skill over the diff/codebase before writing the final report.

## Phase 5 — Rework

For each `[!]` criterion:
1. Log in `LOG.md`: criterion, what failed (evidence), **root-cause hypothesis**. Do not skip the hypothesis — fixing a symptom without the cause produces the next `[!]`.
2. Fix it, re-verify that criterion and any it may have affected.
3. Increment that criterion's `attempts` in `DONE.md` — `attempts` counts **failed** verification rounds (a criterion that passed first time stays at 0).

**When it does not converge:**
- **`limits.max_failures_per_criterion` (default 3) failures on the same criterion** → stop pushing the same approach. Log a "CHANGE OF APPROACH" entry: what you tried, why you think it does not work, the new strategy (another library, another algorithm, split the problem, reproduce in isolation, read the official docs). Reset the counter and try the new approach; work delegated on that criterion now uses `models.complex`.
- **Global ceiling** (`limits.max_verification_rounds`, default 5, or the limit agreed at the gate) → stop. Status BLOCKED. That is not a failure of the skill; it is information for the user.

**What is never valid rework** — this is "making it pass", not "making it work", and it defeats the whole flow:
- loosening, deleting or skipping a test or criterion;
- mocking the very thing that should be tested;
- hardcoding the expected answer;
- changing the text of an **approved** criterion after the gate (provisional ones follow the phase 1 rule).

If an approved criterion proves wrong or impossible (contradictory requirement, the API does not offer it), that is a legitimate discovery: log it, mark it `[?]` with the justification, finish the rest, and bring it to the user in the report. Only the user changes the contract.

## Phase 6 — Report, memory, archive

1. Set the final status in `STATE.md` and write `REPORT.md` (template in `assets/templates/REPORT.md`); give the user the same content in the chat:
   - **Status** in one line: DONE / PARTIAL / BLOCKED / PAUSED. PARTIAL means a requirement of the request was not met — not "I have a suggestion"; optional decisions go as a question at the end of a DONE report. PAUSED means the budget ran out: what is open and how to resume.
   - **Assumptions made without a gate and provisional criteria corrected** (if any) — first, because the user has to validate them.
   - **Criteria table**: criterion, status, short evidence.
   - **Scope deviations and disputed criteria**, with justification.
   - **If BLOCKED**: what blocks, what was tried (LOG summary), and what the user can decide or provide to unblock it.
   - **Where the result is** (files, branch, artifact) and how to run/verify it.
   - **Usage**: the block from `node {baseDir}/scripts/usage.mjs --markdown` (after setting the final status); in the chat, one line — active time, tokens, the most expensive phase.
   Keep it short. The detail is in the files; the report is for deciding.
2. **Memory** (`references/memory-guide.md`): pick the durable learnings of this run — usually 0–3 lines: a command that needed a flag or a service, a pitfall that cost a rework cycle, a decision the user made at the gate that applies beyond this task. With `memory.auto_update: true` write them (`scripts/write-memory.sh`); otherwise list them in the report as suggestions. Always add the Run History line (`date · slug · status · passed/total · ` + `usage.mjs --oneline`) — it is what calibrates the budget of the next similar run. Never write assumptions the user has not confirmed as Standing Decisions.
3. **Clean up**: stop every background process you started (dev servers, watchers) — `LOG.md` has their PIDs.
4. **Archive**: nothing to do now — the run stays in `.longrun/` so the user can read it, and the next `new-run.sh` with the same slug moves it to `.longrun/<slug>/archive/<timestamp>-<slug>/` (`state.per_run_dir: false`: `.longrun/archive/…`); runs with other slugs stay side by side. If `state.versioned: false` and the state dir is not in `.gitignore`, add it.

## Environment: Antigravity, Gemini CLI, Claude Code and others

The flow is the same; what changes is the mechanics of continuing for a long time — `node {baseDir}/scripts/env.mjs` prints them for the current agent; details in `references/environments.md`:
- **Google Antigravity**:
  - `/goal` and `/grill-me` are native: call them (`references/goal.md` / `grill-me.md` say what to do inside them).
  - Subagents: Spawn with `invoke_subagent` (`TypeName`: `"self"` or `"research"`, `Role`: 2-5 word description, `Model`: `flash_lite` / `flash` / `pro` mapped from `models.*`). Reactive notifications wake up execution without busy polling.
  - Interactive gate: Use `ask_question` for structured multiple-choice questions when available.
  - State files in `.longrun/` ensure persistence across session compaction (`/compact`) or restarts.
  - Not detected automatically (no reliable marker variable): init writes `environment: antigravity`, or set `LONGRUN_ENV=antigravity`.
- **Gemini CLI**: `/goal` and `/grill-me` come from the skill (`references/goal.md`, `grill-me.md`); `scripts/install-commands.sh` installs them as `.gemini/commands/*.toml`. Models flash-lite / flash / pro.
- **Claude Code**: `/goal` and `/grill-me` come from the skill; `scripts/install-commands.sh` installs them as `.claude/commands/*.md`. An optional `Stop` hook (`scripts/install-hook.sh`) is the goal-mode engine: it keeps Claude from ending its turn while the run is IN_PROGRESS with open criteria, with a guard against infinite loops — and makes it pause the run once the budget is exceeded. Subagents via the Agent tool with `model` haiku / sonnet / opus. Token usage comes from the session transcripts.
- **Claude app (cloud/desktop)**: task list for progress, `SendUserMessage` for what the user must read when not watching, and — if the task outlives a session — a scheduled continuation that reads `.longrun/STATE.md`. Usage is time only (no transcripts → no token budget).

## Scripts

The `.mjs` scripts need **Node.js 18+** (built-in modules only, no `npm install`); the `.sh` scripts need `bash`. If `node` is missing, tell the user once how to install it (nodejs.org, nvm/fnm, `winget install OpenJS.NodeJS`) and carry on: write the state files by hand from `assets/templates/`, and report usage as wall-clock time from `STATE.md` `started`.

| Script | Purpose |
|---|---|
| `scripts/new-run.sh <slug> [--lean\|--full] [--force] [--per-run]` | Create the state folder (.longrun/<slug>) from templates; archive finished previous runs |
| `scripts/status.mjs [dir] [--json] [--all]` | Where the run stands: phase, status, criteria by state, stuck criteria, next step (--all lists concurrent runs) |
| `scripts/status.mjs --hook` | Claude Code Stop hook mode (also enforces the budget) |
| `scripts/telemetry.mjs [dir] [--event E] [--decision D] [--rationale R]` | Record decisions, rationales and evidence in telemetry.jsonl and LOG.md |
| `scripts/hook.mjs run <hook_name> [dir]` | Lifecycle & interoperability hooks (triggers skills like smart-plan-review after grill-me or commands) |
| `scripts/usage.mjs [--check\|--markdown\|--oneline\|--json]` | Time and tokens of the run (by phase, model, subagent) and budget status; updates `usage.json` and logs phase changes / budget alerts in `LOG.md` |
| `scripts/resources.mjs [--json]` | CPUs, load, free memory → how many subagents may run in parallel, whether a heavy command may start |
| `scripts/install-hook.sh [--shared\|--user\|--uninstall]` | Install/remove the Stop hook in Claude Code settings |
| `scripts/env.mjs [--json\|--get X]` | Environment adapter: which agent, native vs. skill /goal and /grill-me, subagent and question tools, model to pass, warnings |
| `scripts/install-commands.sh [--env E] [--user\|--uninstall]` | Install/remove the skill's `/goal` and `/grill-me` slash commands (Claude Code, Gemini CLI) |
| `scripts/load-config.sh` | Print global + project config |
| `scripts/read-memory.sh` / `write-memory.sh` / `manage-memory.sh` | Read, add, replace, remove, compact, stats of the project memory |
| `scripts/init.sh [--defaults] [--detect] [--global] [--language L] [--mode M] [--env E] [--hooks review\|none] [--budget-time T] [--budget-tokens N] [--unversioned] [--criterion C] [--no-auto-memory] [--companions install\|init\|skip]` | Write `.ai/long-run.yml` (detected commands, models for the agent, hooks, budget) and create/seed memory; optionally install and init the review skills |
| `scripts/skills.sh status\|install\|init\|upgrade [--global\|--project] [name...]` | Companion skills smart-code-review / smart-plan-review: where they are, install the missing ones (then init them here), init them in this project, upgrade everything (smart-long-run included) |
| `scripts/config_get.mjs <section.key> [default]` | Read one config value (project over global) |
