# Grill-me interview (`/grill-me [task]`)

An interview that stress-tests the requirements and the design **before** the contract is locked. In **Antigravity** the native `/grill-me` command runs it; `python3 {baseDir}/scripts/env.py` says which one to use. Everywhere else this protocol is the `/grill-me` — `bash {baseDir}/scripts/install-commands.sh` exposes it as a slash command in Claude Code and Gemini CLI.

Triggers: `/grill-me [task]`, "me questione sobre os requisitos", "interview me on the plan", or the skill recommending it at phase 1 because the task has architectural decisions, several valid paths, ambiguous edge cases or tradeoffs. It replaces the phase 1 gate (it *is* the gate, extended) — never run both.

Native (Antigravity): invoke `/grill-me <task>`, then do steps 4–6 below with what it produced.

## Protocol

1. **Look before asking.** Do the phase 0 reconnaissance (code, attached files, memory). Write `REQUEST.md` and a draft `SPEC.md` / `DONE.md`. Any question the codebase, the docs or the memory can answer, answer it yourself and note the source — never ask it.
2. **Build the decision tree.** List the open decisions, each with its branches: data model and formats, API / CLI signatures, error handling and exit codes, edge cases the request implies (empty input, duplicates, limits, concurrency, encoding), performance and size limits, compatibility, what is out of scope. Order by dependency (a decision that changes others goes first) and then by cost of getting it wrong.
3. **Grill, one decision at a time.** For each open decision ask one question with your **recommended answer first** and why, 2–4 concrete options, and the consequence of each. Use the structured question tool when there is one (`env.py --get questions`): Claude Code `AskUserQuestion`, Antigravity `ask_question`; otherwise numbered options in the chat. Independent questions may be batched (≤ 4 per call); a question whose options depend on an earlier answer waits for it. Push back when an answer conflicts with an earlier one or with the code ("you chose X for R2, but `foo.ts` already does Y — which wins?"). Stop when every branch that changes the work is decided — not when the user gets tired: if they say "you decide", take your recommendation and mark it `(assumed, delegated)`.
4. **Distill.** Each decision becomes a requirement, an out-of-scope line or an assumption in `SPEC.md`, and every requirement has a verifiable criterion in `DONE.md`. Log each decision: `python3 {baseDir}/scripts/telemetry.py <state_dir> --event grill_decision --decision "..." --rationale "..." [--evidence "..."]`.
5. **Close the gate.** Show the contract summary once and get the approval (plus budget, hook and the other gate questions of SKILL.md phase 1). `gate: approved` in `STATE.md`.
6. **Post hook.** `python3 {baseDir}/scripts/hook.py run post_grill_me <state_dir>` — if it answers `invoke_skill` (e.g. `smart-plan-review`), run that skill on the contract now and fold its findings into `SPEC.md` / `DONE.md` before phase 2.

A decision the user confirms that applies beyond this task ("we always use NodeNext") is a candidate Standing Decision for memory at phase 6.
