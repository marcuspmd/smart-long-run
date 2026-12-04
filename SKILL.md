---
name: smart-long-run
description: 'Runs a task unattended until it is verifiably done — a requirements + done-criteria contract, test-first work, an independent verifier with evidence, rework until every criterion passes, resumable state in .longrun/, a time/token budget and integrity checks (Claude Code, Gemini CLI, Antigravity, Codex, others). ALWAYS use it when the user hands the work over to be finished without them — "toca sozinho", "toca até ficar pronto", "roda até ficar pronto", "vou sair", "volto mais tarde", "sem me perguntar", "/long-run", "run this to completion", "keep going until the tests pass", "I''ll be away", "com limite de 3 horas" — even when the task looks small: that phrase is the request for the guarantees, not a size estimate. Also for "continua de onde parou" when .longrun/ exists, "/grill-me" requirement interviews, and "/smart-long-run init | status | upgrade | compare". Not for questions or edits the user is watching.'
license: MIT
metadata:
  version: "1.5.0"
  author: "Marcus Paulo"
  repository: "https://github.com/marcuspmd/smart-long-run"
---

# Smart Long Run

Turns a request into a **verifiable contract** and works on it until every done criterion has evidence that it passed — or the work is blocked, and it says exactly why.

A run has a budget and must not swamp the machine.

Any task; "test" = "check". State files and answers in the configured `language` (default: the user's).

> `{baseDir}` is this skill's install path. Scripts need `bash` and **Node.js 18+** (no `npm install`). Without `node`: say once how to install it, write the state files by hand from `assets/templates/`, report wall-clock time.

## How to invoke

| The user says | What happens |
|---|---|
| "/long-run <task>", "toca sozinho até ficar pronto", a big task with "vou sair" | New run in **goal mode** — `references/goal.md`, then phases 1–6 |
| "/grill-me [task]", "me questione sobre os requisitos" | Phase 1 as an interview — `references/grill-me.md` |
| "continua de onde parou" | Resume: phase 0 |
| More work after a run ended, even after `/clear` | Follow-up — `references/follow-up.md` |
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
```

The **only mandatory gate with the user ends phase 1.** After it, work alone: no permission to continue, no progress stops. Except an irreversible decision (deleting data, publishing, spending, production): prepare it, set `WAITING_USER`, stop.

**Right-sizing.** Fixed rigor: requirements, verifiable criteria, a staged plan, evidence before "done", an honest status. **An explicit long-run request is never "too small"**: create the run and follow every phase.

## State files — `.longrun/<slug>/`

`REQUEST.md` (verbatim) · `SPEC.md` (requirements R1…, out of scope, assumptions) · `DONE.md` (criteria D1…: verify, status, attempts) · `PLAN.md` (stages, steps) · `LOG.md` (append-only, `log.mjs`) · `STATE.md` (resume pointer, budget) · `REPORT.md`. Machine-written, never edit: `usage.json`, `contract.lock.json`, `evidence*`. Formats: `references/state-files.md` (scripts parse them).

`bash {baseDir}/scripts/new-run.sh <slug> [--lean|--full]` creates a run in its own folder; runs live side by side.

**Golden rule:** `plan.mjs start`/`done` around every step (they update `STATE.md`; `done` runs the budget check).

## What holds the run mechanically

(`references/environments.md`, `budget-and-models.md`):

- **Ownership.** A run belongs to its attached sessions: `new-run.sh` attaches its creator; a resuming session runs `node {baseDir}/scripts/session.mjs attach <state_dir>`. Only they are held by the hook and counted. Never touch another's run unasked.
- **Stop hook** (Claude Code, Gemini CLI, Antigravity, Codex; `install-hook.sh`): while `IN_PROGRESS` it sends you back to `STATE.md` instead of ending the turn; it refuses `DONE` with open criteria, integrity findings, unrecorded steps, no "What was done" or no real verifier.
- **Budget.** 4h active time and 10M tokens unless config or gate say otherwise ("no limit" is an explicit choice). `--check` → `OK`, `WARN` (≥ 80%: finish the step, start nothing new, verify, report) or `EXCEEDED` (pause cleanly: `status: PAUSED`, `stop_reason`, "Next step", report).
- **Integrity** (`guard.mjs`). The gate seals the contract — request, approved criteria, the project's test files. A changed approved criterion, an edited or deleted pre-existing test, an added skip marker, or an `[x]` that `verify.mjs` did not see pass shows up in `guard.mjs check` and the report, and holds the hook.
- **Models and load.** Classify every spawn (`explore`, `mechanical`, `implement`, `complex`, `verifier`), class in the description (`[implement] T4.1 …`), and pass exactly the model `env.mjs` prints. The spawn hook logs `spawn (class → model)` and refuses a too-strong one; without it, log it yourself. Respect `resources.mjs`; heavy commands one at a time.

## Phase 0 — Load context, then resume or start

1. `node {baseDir}/scripts/boot.mjs`: config, memory, `env.mjs` (tools, models, hook, budget — act on any WARNING). Memory: Project Commands feed "Nothing broken", Conventions are constraints, Standing Decisions are settled, Known Pitfalls are plan risks.
2. **Resume** — only when asked to continue or clearly the unfinished run (`status.mjs --all`). Attach; read `STATE.md`, `DONE.md`, `PLAN.md`, the tail of `LOG.md`. **Re-verify what is `[x]`** (`verify.mjs` + manual ones): it passed *then*. What fails is `[!]`, a regression handled first. Continue from "Next step"; never redo what is green or the contract. A `PAUSED` run needs a new budget first: confirm it, then `status: IN_PROGRESS`, `stop_reason: none`, `budget_since: <now>`.
3. **Follow-up** — more work on what a finished run delivered: reopen that run (`references/follow-up.md`), never work outside it.
4. **New run** — a different task, even with other runs unfinished: leave those alone. Reconnaissance first (code, files, conventions, commands). Then `new-run.sh <slug>`.

## Phase 1 — Contract and gate

Request verbatim into `REQUEST.md`, then `SPEC.md`, `DONE.md`.

**Extract requirements sentence by sentence.** Each sentence of `REQUEST.md` is a requirement, an assumption or context. Attached files demand things the text never mentions. A forgotten buried requirement is the costliest failure.

**SPEC** says *what*, not *how*: requirements R1…, what is **out of scope**, the **assumptions** you made.

**DONE** — each criterion **verifiable by someone who did not do the work** ("clean code" fails; "`npm run lint` exits 0" passes), **linked to requirements** (D3 → R2, R4), with its **verification method**. Start `verify:` with the backticked command when one can decide it (`` `npm test` exits 0``; no backtick inside) — `verify.mjs` runs exactly that; `verify.mjs --lint` before the gate. Other methods (open a file, measure) are manual. **Every case the request names** (an input and its output, "às vezes vem linha zoada") gets a criterion that runs *that* case — bad input also a nasty variant (unclosed quote, wrong type); "suite passes" does not cover it. Totals, KPIs, lists: a criterion with more data than one page. Research: deciding claims cite source URLs. Screen change → screenshot criterion. Env vars go **in** the command. Always add the "Nothing broken" criteria that apply: project commands, every `always_criteria` entry, `guard.mjs scope <state_dir> <paths…>` (skips pre-existing files). Mark what blocks what: `| after: D3`, `| files: src/x/**` (`references/parallel.md`).

**Vague request** ("e tudo mais", "etc.", no observable outcome) → turn each filler into options from the code and run `/grill-me` (`references/grill-me.md`). So do architectural decisions, several valid paths, ambiguous edge cases.

**The gate.** Present at once the contract summary and **every** question that changes the work, via the question tool `env.mjs` names (≤ 4 per call, recommended first); a second round for questions that depend on it, and after a free-text answer that changes the approach (restate the new reading first). Include the **budget** (default or Run History), `env.mjs`'s cache line and, if relevant, dependencies, commits, delivery, the hook. Record `gate: approved` and the budget in `STATE.md` and `LOG.md`; the next `--check` seals the contract.

**User not present** ("vou sair", no answer): do not stall. Take the most reasonable reading, mark the choices `(assumed, no gate)` in `SPEC.md` and your criteria `(provisional)`, set `gate: assumed`, keep the default budget, go on. The report puts these first.

**Approved vs. provisional.** An approved criterion is contract: only the user changes it. A provisional one is your translation; if it misdescribes its requirement, fix it and log `criterion corrected: before / after / why`. It must still demand all the *request* demands.

## Phase 2 — Plan (every run)

`node {baseDir}/scripts/plan.mjs <state_dir> draft` lays the open criteria out in **stages** from `after:` / `files:`: `parallel` (disjoint files — one subagent per step) or `sequential`, as the dependencies give. Then make it real: name stages, split big steps, replace every `<fill…>` with **context** (files, exact interfaces), **how** and **check** (subagents start from it). Serial schedule = false `after:` or too-wide `files:`: fix DONE.md, re-draft. Format: `references/state-files.md`.

## Phase 3 — Execution loop

Per step — **no code before its `start`**: `plan.mjs start T<n>` → do it (failing test → implementation → passing test → refactor) → `plan.mjs done T<n> --summary "what was built" --verify --next` (runs its criteria, starts what is ready; `--note` logs) → commit per stage if enabled

**Parallel stage = subagents, mandatory:** `plan.mjs start T2.1 T2.2 …` prints one brief per step — spawn them all **in one message** (`references/parallel.md`), then end your turn — never poll; start a step once its `after:` is done (`ready NOW`), not when its stage ends. `by: main` needs `--deviation "why"`; a PreToolUse guard keeps the main session off those files (not in Gemini CLI).

**Context is cost**: tests, builds, SQL go through `node {baseDir}/scripts/quiet.mjs <state_dir> -- <cmd>` (a guard denies bare ones); past `limits.handoff_context` every step goes to a subagent.

**Scope:** needed, not in SPEC → do it, log it; nice to have → SPEC "Out-of-scope ideas". A dashboard `[note nN]` is context, never contract. **Budget:** `WARN` → no new stage; `EXCEEDED` → pause; never skip verification for one more step.

## Phase 4 — Verification

**Start early:** when `plan.mjs done` says a stage is delivered, spawn the verifier in the background on `verification.mjs scope <state_dir> --early`, keep executing, `record --early`. When every step is done, verify **all** criteria (the final round judges what is left or changed).

1. `node {baseDir}/scripts/verify.mjs <state_dir>` runs and records every command criterion (a pass on unchanged files is reused; `--fresh` reruns) (and keeps the screenshots/reports e2e commands write); do the manual ones yourself and keep every screenshot: `evidence.mjs attach <state_dir> D<n> <file> --caption "…"`.
2. **Independent verifier** (`references/verifier.md`): a subagent that did not watch the work (`models.verifier`), given `REQUEST.md`, `SPEC.md`, `DONE.md`, the artifacts, `plan.mjs report`, `guard.mjs check` and, after a round, `verification.mjs scope` — never `LOG.md`. It opens the built output (green test on a stub ≠ pass). No spawn tool: self-check. **Record it:** `node {baseDir}/scripts/verification.mjs record <state_dir>` reads its answer verbatim from its transcript; no approved round → the guard holds `DONE`.
3. Re-read `REQUEST.md` sentence by sentence against the result (not SPEC).
4. `node {baseDir}/scripts/guard.mjs check <state_dir>` must be clean. A test that legitimately had to change gets `guard.mjs ack <id> --reason "…"` and stays in the report; everything else gets fixed.

Mark `[x]` with evidence or `[!]`. Verifier disagrees → the stricter view wins until investigated. All `[x]` and a clean guard → phase 6 with DONE.

## Phase 5 — Rework

For each `[!]`: log the evidence and a **root-cause hypothesis** → fix → re-verify it and what it may have affected → increment `attempts` (failed rounds only).

- **3 failures on one criterion** (`limits.max_failures_per_criterion`; `record` warns) → log "CHANGE OF APPROACH" (tried, why it fails, new strategy); `models.complex` from now on. A new reason each round = a moving bar (`verifier.md`); unmeetable as written → `[?]`, ask.
- **Round limit** (`limits.max_verification_rounds`; `record` prints `regular round n/max`) → BLOCKED. Early rounds never count.
- **New criteria from findings:** only blocking/high ones; the rest → SPEC "Out-of-scope ideas" (`verifier.md`).

**Never valid rework** ("making it pass", not "making it work"): loosening, deleting or skipping a test or criterion; mocking the very thing under test; hardcoding the expected answer; changing an **approved** criterion's text.

An approved criterion that proves wrong or impossible: log it, mark it `[?]` with why, finish the rest, bring it to the user — only the user changes the contract.

## Phase 6 — Report, memory, archive

1. Final status in `STATE.md`, then `node {baseDir}/scripts/report.mjs <state_dir>`: it writes `REPORT.md` from the records (screenshots full size at the end). Fill its `<fill…>`: the summary (PARTIAL = requirement unmet; PAUSED = out of budget) and **How to run it** — the exact commands (install, env, seed, start, URLs, accounts, tests), one `###` each. Short version in the chat, **listing every `(assumed, no gate)` choice**.
2. **Memory** (`references/memory-guide.md`): the 0–3 durable learnings and the Run History line (`date · slug · status · passed/total · ` + `usage.mjs --oneline`) that calibrates the next budget. Unconfirmed assumptions are never Standing Decisions.
3. Stop every background process you started: start them with `node {baseDir}/scripts/procs.mjs <state_dir> start -- <cmd>`, end with `… stop --all`.

Scripts: `scripts/` (`dashboard.mjs`: offer at the gate). Extras: `references/optional.md`.
