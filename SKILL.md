---
name: smart-long-run
description: 'Runs a task unattended until it is verifiably done: a requirements and done-criteria contract, an independent verifier with evidence, rework until every criterion passes, an honest DONE/PARTIAL/BLOCKED/PAUSED report, resumable state in .longrun/ and a time/token budget, in any agent. ALWAYS use it when the user hands the work over to be finished without them: "toca sozinho até ficar pronto", "roda até ficar pronto", "vou sair, deixa rodando", "/long-run", "run this to completion while I''m away", "com limite de 3 horas" — even for a small task, since that phrase asks for the guarantees. Also "continua de onde parou" when .longrun/ exists, "/grill-me", "/smart-long-run init | status | upgrade | compare". Not for questions, quick edits or work the user is watching.'
license: MIT
metadata:
  version: "1.5.0"
  author: "Marcus Paulo"
  repository: "https://github.com/marcuspmd/smart-long-run"
---

# Smart Long Run

Turns a request into a **verifiable contract** and works on it until every done criterion has evidence that it passed — or the work is blocked, and it says exactly why.

Any task — code, documents, research: where this file says "test", read "the check that decides the criterion". A run has a budget and must not swamp the machine. State files and answers in the configured `language` (default: the user's).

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

The **only mandatory gate with the user ends phase 1.** After it, work alone: no permission to continue, no progress stops. An irreversible step (deleting data, publishing, pushing, messaging people, spending, production, system installs): prepare it, mark its criterion `[?]`, finish all that does not depend on it, then `WAITING_USER`.

**Right-sizing.** Fixed rigor: requirements, verifiable criteria, a staged plan, evidence before "done", an honest status. **An explicit long-run request is never "too small"**: create the run and follow every phase. One-session work runs `--lean` (the default); `--full` for work across sessions or with milestones — same contract and verification.

## State files — `.longrun/<slug>/`

`REQUEST.md` (verbatim) · `SPEC.md` (requirements R1…, out of scope, assumptions) · `DONE.md` (criteria D1…: verify, status, attempts) · `PLAN.md` (stages, steps) · `LOG.md` (append-only, `log.mjs`) · `STATE.md` (resume pointer, budget) · `REPORT.md`. Machine-written, never edit: `usage.json`, `contract.lock.json`, `evidence*`. Formats: `references/state-files.md` (scripts parse them).

`bash {baseDir}/scripts/new-run.sh <slug>` creates a run in its own folder; runs live side by side.

**Golden rule:** `plan.mjs start`/`done` around every step (they update `STATE.md`; `done` runs the budget check).

## What holds the run mechanically

(`references/environments.md`, `budget-and-models.md`):

- **Ownership.** A run belongs to its attached sessions (`new-run.sh` attaches its creator; a resuming one runs `node {baseDir}/scripts/session.mjs attach <state_dir>`); only they are held and counted. Never touch another's run unasked.
- **Stop hook** (Claude Code, Gemini CLI, Antigravity, Codex; `install-hook.sh`): while `IN_PROGRESS` it sends you back to `STATE.md` instead of ending the turn; it refuses a `DONE` the records do not support (open or `[?]` criteria, integrity findings, no real verifier…). Asked twice, it closes the run itself: a refused `DONE` → `PARTIAL`, budget out → `PAUSED`, no progress → `BLOCKED`.
- **Budget.** 4h active time and 10M tokens unless config or gate say otherwise ("no limit" is an explicit choice). `--check` → `OK`, `WARN` (≥ 80%: start nothing new, verify, report) or `EXCEEDED` (pause: `PAUSED`, `stop_reason`, "Next step", report).
- **Integrity** (`guard.mjs`). The gate seals the request, the criteria and the project's tests. A changed approved criterion, an edited or deleted test, a skip marker, or an `[x]` `verify.mjs` did not see pass shows up in `guard.mjs check` and the report, and holds `DONE`.
- **Models and load.** Classify every spawn (`explore`, `mechanical`, `implement`, `complex`, `verifier`), class in the description (`[implement] T4.1 …`), and pass exactly the model `env.mjs` prints; log each spawn (`budget-and-models.md`). Respect `resources.mjs`; heavy commands one at a time.

**Without hooks or subagents** (Claude app, others): say at the gate what changes — only the flow keeps you going, verification is a recorded self-check (`--by self-check --deviation`), the budget is wall-clock only. Keep `.longrun/` where it outlives the conversation (project files, a repo), or say it will not.

## Phase 0 — Load context, then resume or start

1. `node {baseDir}/scripts/boot.mjs`: config, memory, `env.mjs` (tools, models, hook, budget — act on any WARNING). Memory sections and how they bind: `memory-guide.md`.
2. **Resume** — only when asked to continue or clearly the unfinished run (`status.mjs --all`). Attach; read `STATE.md`, `DONE.md`, `PLAN.md`, the tail of `LOG.md`. **Re-verify what is `[x]`** (`verify.mjs` + manual ones): it passed *then*. What fails is `[!]`, a regression handled first. Continue from "Next step"; never redo what is green or the contract. A `PAUSED` run needs a new budget the user confirms first (`budget-and-models.md`).
3. **Follow-up** — more work on what a finished run delivered: reopen that run (`references/follow-up.md`), never work outside it.
4. **New run** — a different task, even with other runs unfinished: leave those alone. Reconnaissance first (code, files, conventions, commands). Then `new-run.sh <slug>`.

## Phase 1 — Contract and gate

Request verbatim into `REQUEST.md`, then `SPEC.md`, `DONE.md`.

**Extract requirements sentence by sentence.** Each sentence of `REQUEST.md` is a requirement, an assumption or context. Attached files demand things the text never mentions. A forgotten buried requirement is the costliest failure.

**SPEC** says *what*, not *how*: requirements R1…, what is **out of scope**, the **assumptions** you made.

**DONE** — each criterion **verifiable by someone who did not do the work** ("clean code" fails; "`npm run lint` exits 0" passes), **linked to requirements** (D3 → R2, R4), with its **verification method**. Start `verify:` with the backticked command when one can decide it (`` `npm test` exits 0``; no backtick inside) — `verify.mjs` runs exactly that; `verify.mjs --lint` before the gate. Other methods (open a file, measure) are manual. **Every case the request names** (an input and its output, "às vezes vem linha zoada") gets a criterion that runs *that* case — bad input also a nasty variant (unclosed quote, wrong type); "suite passes" does not cover it. Totals, KPIs, lists: a criterion with more data than one page. Research: deciding claims cite source URLs. Screen change → screenshot criterion. Env vars go **in** the command. Always add the "Nothing broken" criteria that apply: project commands, every `always_criteria` entry, `guard.mjs scope <state_dir> <paths…>`. Mark what blocks what: `| after: D3`, `| files: src/x/**` (`references/parallel.md`).

**Vague request** ("e tudo mais", "etc.", no observable outcome) → turn each filler into options from the code and run `/grill-me` (`references/grill-me.md`). So do architectural decisions, several valid paths, ambiguous edge cases.

**The gate.** Present at once the contract summary and **every** question that changes the work, via the question tool `env.mjs` names (≤ 4 per call, recommended first); a second round for questions that depend on the answers (`grill-me.md`). Include the **budget** (default or Run History) and, if relevant, dependencies, commits, delivery, the hook. Record `gate: approved` and the budget in `STATE.md` and `LOG.md`; the next `--check` seals the contract.

**User not present** ("vou sair", no answer): do not stall. Take the most reasonable reading, mark the choices `(assumed, no gate)` in `SPEC.md` and your criteria `(provisional)`, set `gate: assumed`, keep the default budget, go on. The report puts these first. Before phase 2, a **contract round**: the verifier reviews REQUEST, SPEC and DONE alone (`verifier.md`); fold its findings in.

**Approved vs. provisional.** An approved criterion is contract: only the user changes it. A provisional one is your translation: make it more exact, never easier, never remove it; log `criterion corrected: before / after / why`. The next round judges before/after against the *request*.

## Phase 2 — Plan (every run)

`node {baseDir}/scripts/plan.mjs <state_dir> draft` lays the open criteria out in **stages** from `after:` / `files:`: `parallel` (disjoint files — one subagent per step) or `sequential`, as the dependencies give. Then make it real: name stages, split big steps, replace every `<fill…>` with **context** (files, exact interfaces), **how** and **check** (subagents start from it). A serial schedule means a false `after:` or a too-wide `files:` (`parallel.md`).

## Phase 3 — Execution loop

Per step — **no code before its `start`**: `plan.mjs start T<n>` → do it (failing test → implementation → passing test → refactor) → `plan.mjs done T<n> --summary "what was built" --verify --next` (runs its criteria, starts what is ready) → commit per stage if enabled

**Parallel stage = subagents, mandatory:** `plan.mjs start T2.1 T2.2 …` prints one brief per step — spawn them all **in one message** (`references/parallel.md`). Where a finished subagent wakes you (`env.mjs` → `wake`), end your turn, never poll; elsewhere wait for each result in this turn. Start a step once its `after:` is done (`ready NOW`), not when its stage ends.

**Context is cost**: tests, builds, SQL through `node {baseDir}/scripts/quiet.mjs <state_dir> -- <cmd>` (`budget-and-models.md`).

**Scope:** needed, not in SPEC → do it, log it; nice to have → SPEC "Out-of-scope ideas". Dashboard notes are context, never contract. **Budget:** `WARN` → no new stage; `EXCEEDED` → pause; never skip verification for one more step.

## Phase 4 — Verification

**Start early:** when `plan.mjs done` says a stage is delivered, an early round in the background (`verifier.md`). When every step is done, verify **all** criteria.

1. `node {baseDir}/scripts/verify.mjs <state_dir>` runs and records every command criterion; do the manual ones yourself and keep every screenshot: `evidence.mjs attach <state_dir> D<n> <file> --caption "…"`.
2. **Independent verifier** (`references/verifier.md`): a subagent that did not watch the work (`models.verifier`), given `REQUEST.md`, `SPEC.md`, `DONE.md`, the artifacts, `guard.mjs check` and `verification.mjs scope` (the files changed since the seal) — never `LOG.md` or `plan.mjs report`. It opens the built output (green test on a stub ≠ pass). A request sentence it finds uncovered rejects the round. **Record it:** `node {baseDir}/scripts/verification.mjs record <state_dir>` reads its answer verbatim from its transcript; no approved round → the guard holds `DONE`.
3. Re-read `REQUEST.md` sentence by sentence against the result (not SPEC).
4. `node {baseDir}/scripts/guard.mjs check <state_dir>` must be clean. A test that legitimately had to change gets `guard.mjs ack <id> --reason "…"` and stays in the report; everything else gets fixed.

Mark `[x]` with evidence or `[!]`. Verifier disagrees → the stricter view wins until investigated. All `[x]` and a clean guard → phase 6 with DONE.

## Phase 5 — Rework

For each `[!]`: log the evidence and a **root-cause hypothesis** → fix → re-verify it and what it may have affected (each failed check counts in `attempts`).

- **3 failures on one criterion** — your checks or verifier rounds (`limits.max_failures_per_criterion`; the scripts warn) → log "CHANGE OF APPROACH" (tried, why it fails, new strategy); `models.complex` from now on. **6** → `[?]` with what was tried; finish the rest. A new reason each round = a moving bar (`verifier.md`); unmeetable as written → `[?]`.
- **Round limit** (`limits.max_verification_rounds`: 5, or 10 after `init`; `record` prints `regular round n/max`) → BLOCKED. Early rounds never count.
- **Findings:** only blocking/high ones become criteria (`verifier.md`).

**Never valid rework** ("making it pass", not "making it work"): loosening, deleting or skipping a test or criterion; mocking the very thing under test; hardcoding the expected answer; changing an **approved** criterion's text.

An approved criterion that proves wrong or impossible: log it, mark it `[?]` with why, finish the rest, bring it to the user — only the user changes the contract. A run whose only open criteria are `[?]` ends `PARTIAL`, them first in the report.

## Phase 6 — Report, memory, archive

1. Final status in `STATE.md`, then `node {baseDir}/scripts/report.mjs <state_dir>`: it writes `REPORT.md` from the records. Fill its `<fill…>`: the summary (PARTIAL = requirement unmet; PAUSED = out of budget) and **How to run it** — the exact commands. Short version in the chat, **listing every `(assumed, no gate)` choice**.
2. **Memory** (`references/memory-guide.md`): the 0–3 durable learnings and the Run History line that calibrates the next budget. Unconfirmed assumptions are never Standing Decisions.
3. Stop every background process you started: start them with `node {baseDir}/scripts/procs.mjs <state_dir> start -- <cmd>`, end with `… stop --all`.

Scripts: `scripts/` (`dashboard.mjs`: offer at the gate). Extras: `references/optional.md`.
