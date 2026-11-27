---
name: smart-long-run
description: Runs a long, autonomous task end to end until it is verifiably done — a requirements + done-criteria contract agreed up front, test-first execution, independent verification with evidence, rework until every criterion passes, resumable state in .longrun/, a time/token budget and mechanical integrity checks. Works in Claude Code, Gemini CLI, Antigravity, Codex and other agents. Use when the user wants the agent to work alone until it is finished — "/long-run", "toca sozinho", "roda até ficar pronto", "keep going until the tests pass", "run this to completion", "com limite de 3 horas" — or hands over a big task (feature, migration, research, document) expecting the checked result; when the user says "continua de onde parou" and a .longrun/ folder exists; for "/grill-me" requirement interviews; and for "/smart-long-run init | status | upgrade | compare". Not for quick questions or one-step edits.
license: MIT
metadata:
  version: "1.3.0"
  author: "Marcus Paulo"
  repository: "https://github.com/marcuspmd/smart-long-run"
---

# Smart Long Run

Turns a request into a **verifiable contract** and works on it until every done criterion has evidence that it passed — or the work is blocked, and it says exactly why.

A run has a budget and must not swamp the machine.

Any task — code, research, documents, spreadsheets, 3D parts; "test" means "objective check". Write state files and answers in the configured `language` (default: the user's).

> `{baseDir}` is this skill's install path. Scripts need `bash` and **Node.js 18+** (no `npm install`). Without `node`: say once how to install it, write the state files by hand from `assets/templates/`, report wall-clock time.

## How to invoke

| The user says | What happens |
|---|---|
| "/long-run <task>", "toca sozinho até ficar pronto", a big task with "vou sair" | New run in **goal mode** — `references/goal.md`, then phases 1–6 |
| "/grill-me [task]", "me questione sobre os requisitos" | Phase 1 as an interview — `references/grill-me.md` |
| "continua de onde parou" | Resume: phase 0 |
| "/smart-long-run init" · "status" · "upgrade" · "compare <request>" | `references/init-workflow.md` · `scripts/status.mjs` · `references/optional.md` · `references/compare.md` |
| "how much did it spend?" · "remember that…" | `scripts/usage.mjs` · `references/memory-guide.md` |
| "install the long-run hook / commands" | `references/environments.md` |

## Overview

```
0. Load config + memory + environment · resume or new run
1. Contract (REQUEST + SPEC + DONE + budget)  →  GATE with the user
2. Plan  →  3. Execution loop  →  4. Verification (yours, verify.mjs, an independent verifier)
   →  (failed?) 5. Rework → back to 3/4
6. Report (DONE | PARTIAL | BLOCKED | PAUSED) · integrity · usage · memory
   (after every step: usage.mjs --check — over budget → PAUSED)
```

The **only mandatory gate with the user is at the end of phase 1.** After it, work alone: no permission to continue, no progress stops. Exception: an irreversible decision (deleting data, publishing, spending, production) — prepare it, set `WAITING_USER`, stop.

**Right-sizing.** The rigor is fixed: requirements from the request, verifiable criteria, a plan of stages, evidence before "done", an honest status. Config `mode` (lean default, full for work spanning sessions) scales the rest. Tests are proportional — enough to convince a skeptical reviewer.

## State files — `.longrun/<slug>/`

State lives in files, not in the conversation: `REQUEST.md` (verbatim request) · `SPEC.md` (requirements R1…, out of scope, assumptions) · `DONE.md` (criteria D1…: how to verify, status, attempts) · `PLAN.md` (stages and steps) · `LOG.md` (append-only diary) · `STATE.md` (resume pointer, budget) · `REPORT.md`. Machine-written, never edit: `usage.json`, `contract.lock.json`, `evidence.jsonl`. Formats: `references/state-files.md` — keep the structure exact, the scripts parse it.

`bash {baseDir}/scripts/new-run.sh <slug> [--lean|--full]` creates a run in its own folder; several live side by side.

**Golden rule:** `plan.mjs start` / `done` around every step (they update `STATE.md`), then `node {baseDir}/scripts/usage.mjs <state_dir> --check`.

## What holds the run mechanically

Mechanics that do not depend on you remembering (`references/environments.md`, `budget-and-models.md`):

- **Ownership.** A run belongs to its attached sessions: `new-run.sh` attaches its creator; a resuming session runs `node {baseDir}/scripts/session.mjs attach <state_dir>`. Only they are held by the hook and counted. Never touch another session's run unless the user asks.
- **Stop hook** (Claude Code, Gemini CLI, Antigravity, Codex; `install-hook.sh`): while the run is `IN_PROGRESS` it sends you back to `STATE.md` instead of ending the turn, and refuses `DONE` with open criteria, integrity findings, unrecorded plan steps, no "What was done" or no real verifier.
- **Budget.** 4h active time and 10M tokens unless config or gate say otherwise ("no limit" is an explicit choice). `--check` → `OK`, `WARN` (≥ 80%: finish the current task, start nothing new, verify, report) or `EXCEEDED` (pause at a clean point: `status: PAUSED`, `stop_reason`, "Next step", report).
- **Integrity** (`guard.mjs`). The gate seals the contract — request, approved criteria, the project's test files. A changed approved criterion, an edited or deleted pre-existing test, an added skip marker, or an `[x]` on a command criterion that `verify.mjs` did not see pass shows up in `guard.mjs check` and in the report, and holds the hook.
- **Models and load.** Classify every subagent spawn — `explore`, `mechanical`, `implement`, `complex`, `verifier` — pass the model `env.mjs` prints for the class and log `spawn (explore → haiku): <task>`. No more subagents at once than `scripts/resources.mjs` allows; heavy commands one at a time; stop the background processes you started.

## Phase 0 — Load context, then resume or start

1. `bash {baseDir}/scripts/load-config.sh`, `bash {baseDir}/scripts/read-memory.sh`, `node {baseDir}/scripts/env.mjs` (subagent and question tools, models, hook, budget — act on any WARNING). From memory: Project Commands feed "Nothing broken", Conventions are constraints, Standing Decisions are settled (do not ask again), Known Pitfalls are plan risks.
2. **Resume** — only when the user asks to continue or the request is clearly the unfinished run (`status.mjs --all` lists them). Attach, read `STATE.md`, `DONE.md`, the tail of `LOG.md`, `PLAN.md`. **Re-verify what is already `[x]`** (`verify.mjs` plus the manual ones): an `[x]` says it passed *then*. What fails becomes `[!]`, is logged as a regression (evidence + root-cause hypothesis) and handled first. Then continue from "Next step"; do not redo what is green or the contract. A `PAUSED` run needs a new budget first: confirm it, then `status: IN_PROGRESS`, `stop_reason: none`, `budget_since: <now>`.
3. **New run** — a different task, even with other runs unfinished: leave those alone. Reconnaissance first (code, attached files, conventions, commands). Then `new-run.sh <slug>`.

## Phase 1 — Contract and gate

Paste the request, verbatim, into `REQUEST.md`; then write `SPEC.md` and `DONE.md`.

**Extract requirements sentence by sentence.** Conversational requests hide requirements. Classify every sentence of `REQUEST.md`: requirement, assumption or context. Read attached files too — they demand things the text never mentions (negatives in parentheses, separators, BOM). A forgotten buried requirement is the most common, most expensive failure.

**SPEC** says *what*, not *how*: requirements R1…, what is **out of scope**, the **assumptions** you made.

**DONE** — each criterion **verifiable by someone who did not do the work** ("clean code" fails; "`npm run lint` exits 0" passes), **linked to requirements** (D3 → R2, R4), with its **verification method**. Start `verify:` with the backticked command whenever a command can decide it (`` `npm test` exits 0``): `verify.mjs` runs exactly that. Other methods (open a file, measure) are manual. Always add the "Nothing broken" criteria that apply: project commands, every `always_criteria` entry, "no file outside the scope changed without a log entry". Mark what blocks what: `| after: D3`, `| files: src/x/**` (`references/parallel.md`).

Architectural decisions, several valid paths or ambiguous edge cases → recommend `/grill-me`, which replaces the plain gate with an interview.

**The gate.** Present at once the contract summary and **every** question that would change the work, with the question tool `env.mjs` names (≤ 4 per call, recommended option first); a second round only for questions that depend on the first. Include the **budget** (the default, or a value from the memory Run History) and, when relevant, dependencies, commits, where to deliver, the stop hook. Record `gate: approved` and the budget in `STATE.md` and `LOG.md`; the next `--check` seals the contract.

**User not present** ("vou sair", no answer): do not stall. Take the most reasonable reading, mark the choices `(assumed, no gate)` in `SPEC.md` and your criteria `(provisional)`, set `gate: assumed`, keep the default budget, go on. The report puts these first.

**Approved vs. provisional.** An approved criterion is contract: only the user changes it. A provisional one is your translation; if it misdescribes its requirement, fix it and log `criterion corrected: before / after / why`. The new text must still demand everything the *request* demands — otherwise it is loosening.

## Phase 2 — Plan (every run)

`node {baseDir}/scripts/plan.mjs <state_dir> draft` lays the open criteria out in **stages** from `after:` / `files:`: `parallel` (independent, disjoint files — one subagent per step) or `sequential` (in order), mixed as the dependencies give (e.g. sequential → parallel → sequential). Then make it a real plan: name each stage, split big steps (T2.1, T2.2…), replace every `<fill…>` with **how** (files, components, data, edge cases) and **check**. A serial schedule usually means false `after:` or too-wide `files:` — fix DONE.md and re-draft. In code, test first. Format: `references/state-files.md`.

## Phase 3 — Execution loop

Per step: `plan.mjs start T<n>` → do it (failing test → implementation → passing test → refactor) → its local checks → `plan.mjs done T<n> --summary "what was built"` (records the files from git; keeps `STATE.md`, `LOG.md`, the % and the dashboard true) → commit per stage if enabled.

**Parallel stage = subagents, mandatory:** start all its steps (`plan.mjs start T2.1 T2.2 --by subagent`) and spawn one subagent per step **in the same turn** (`references/parallel.md`). Doing a parallel stage yourself, one by one, is a deviation: log why.

**Scope:** needed but not in SPEC → do it, log it; nice to have → "Out-of-scope ideas" in `SPEC.md`. **Budget:** at `WARN` start no new stage, at `EXCEEDED` pause — never skip verification for one more step.

## Phase 4 — Verification

When every step is done, verify **all** criteria, not only the last ones.

1. `node {baseDir}/scripts/verify.mjs <state_dir>` runs and records every command criterion; do the manual ones yourself. Evidence goes next to each criterion in `DONE.md`.
2. **Independent verifier** (`references/verifier.md`): a subagent that did not watch the work (`models.verifier`), given `REQUEST.md`, `SPEC.md`, `DONE.md`, the artifacts, `plan.mjs report` and `guard.mjs check` — never `LOG.md`. It opens the built code/output: a green test on a stub is not a pass. No subagents: the self-check in that file. **Record every answer in full:** `node {baseDir}/scripts/verification.mjs record <state_dir> --file <answer>`; no approved round → the guard holds `DONE`.
3. Re-read `REQUEST.md` sentence by sentence against the delivered result (not against SPEC).
4. `node {baseDir}/scripts/guard.mjs check <state_dir>` must be clean. A test that legitimately had to change gets `guard.mjs ack <id> --reason "…"` and stays in the report; everything else gets fixed.

Mark `[x]` with evidence or `[!]`. If the verifier disagrees, the stricter view wins until investigated. All `[x]` and a clean guard → phase 6 with DONE.

## Phase 5 — Rework

For each `[!]`: log the evidence and a **root-cause hypothesis** (fixing a symptom produces the next `[!]`) → fix → re-verify it and what it may have affected → increment `attempts` (failed rounds only).

- **3 failures on one criterion** (`limits.max_failures_per_criterion`) → log "CHANGE OF APPROACH": what you tried, why it does not work, the new strategy. Reset the counter; delegated work on it now uses `models.complex`.
- **5 verification rounds** (`limits.max_verification_rounds`) → stop, status BLOCKED. That is information for the user, not a failure.

**Never valid rework** — "making it pass", not "making it work":
- loosening, deleting or skipping a test or criterion;
- mocking the very thing that should be tested;
- hardcoding the expected answer;
- changing the text of an **approved** criterion after the gate.

An approved criterion that proves wrong or impossible is a legitimate discovery: log it, mark it `[?]` with the justification, finish the rest, bring it to the user. Only the user changes the contract.

## Phase 6 — Report, memory, archive

1. Final status in `STATE.md`, then `REPORT.md` from the template — status line first (PARTIAL = a requirement was not met; PAUSED = budget ran out), the assumptions and corrected provisional criteria, **what was built** (`plan.mjs report`: each step's delivery and the files changed — not just which tests ran), the criteria table, deviations, blocker, where the result is, plus `guard.mjs check --markdown` and `usage.mjs --markdown`. Give it, short, in the chat too.
2. **Memory** (`references/memory-guide.md`): the 0–3 durable learnings and the Run History line (`date · slug · status · passed/total · ` + `usage.mjs --oneline`), which calibrates the next budget. Never record unconfirmed assumptions as Standing Decisions.
3. Stop every background process you started. The run stays in `.longrun/`; the next `new-run.sh` with the same slug archives it.

## Scripts

`new-run.sh` · `session.mjs attach|show` · `status.mjs [--all]` · `usage.mjs` · `verify.mjs [D…]` (command criteria) · `plan.mjs draft|start|done|report` (stages, progress %) · `waves.mjs [--stages]` (what can run in parallel) · `verification.mjs record|list|show` (verifier rounds) · `guard.mjs check|seal|ack` · `dashboard.mjs` (live page: criteria, agents, timeline — offer it at the gate, run it in background) · `env.mjs` · `resources.mjs` · `install-hook.sh` / `install-commands.sh` · `load-config.sh`, `*-memory.sh`, `init.sh`.

Optional extras (lifecycle hooks, companion skills, decision log): `references/optional.md`.
