# Grill-me interview (`/grill-me [task]`)

An interview that stress-tests the requirements and the design **before** the contract is locked. It is the skill's own protocol in every agent; `bash {baseDir}/scripts/install-commands.sh` exposes it as a slash command in Claude Code and Gemini CLI. (With `adapters.grill_me: native` in the config, use the agent's own command instead and then do steps 4–6 below with what it produced.)

Triggers: `/grill-me [task]`, "me questione sobre os requisitos", "interview me on the plan", or the skill recommending it at phase 1 because the task has architectural decisions, several valid paths, ambiguous edge cases or tradeoffs. It replaces the phase 1 gate (it *is* the gate, extended) — never run both.

## Vague request: decompose before the gate

Phase 1 checks every request before writing the contract. A request is **vague** when it shows two or more of:

- open-ended fillers in place of what is wanted: "e tudo mais", "etc.", "and so on", "everything", "tudo", "o resto";
- no observable outcome: nothing says what is checked, against what, or what counts as done;
- a big task in one or two sentences, with no scenario, data, environment or deliverable named;
- a verb with no object: "test it", "verify it", "make it better".

Example: "quero agora fazer testes e2e, e verificar tanto no banco de dados e tudo mais se foi feito a dedução correta
dos valores e tudo mais" (gia, `billing-e2e-real`). It has "e tudo mais" twice and names no scenario, deliverable or
place for the tests. The run asked four questions with options the agent made up, then got a free-text answer that
changed the approach ("look at the benchmarks… we will also need the sign-up part"). It still went straight to
"approve?". The user's meaning of "e tudo mais" never came back to them to confirm.

When a request is vague:

1. **Reconnaissance first** (as always), so the decomposition comes from the code, not from guesses.
2. **Spell out each filler.** For every "e tudo mais", list the concrete things it could cover in *this* project
   (tables, flows, edge cases, reports), drawn from the code and docs. Ask with `multiSelect` so the user ticks
   what is in scope. Whatever they leave unticked goes in "Out of scope", not into an assumption.
3. **Run this interview** (the protocol below) instead of the plain gate. Say so in one line ("the request leaves
   X, Y and Z open; I'll ask about them one at a time before the contract"). With the user away (`gate: assumed`),
   take the narrowest reading that still covers every named noun. List each filler you did not expand first
   in the report.
4. **A free-text answer that changes the approach reopens the questions.** When an answer is not one of the options
   and moves the work somewhere else (another tool, another place, a part nobody had mentioned), do not go
   straight to approval. Read what it points to. Restate the new understanding in two or three lines. Ask the
   questions that depend on it (where it lives, what it adds, what it replaces). Only then show the contract.

## Protocol

1. **Look before asking.** Do the phase 0 reconnaissance (code, attached files, memory). Write `REQUEST.md` and a draft `SPEC.md` / `DONE.md`. Any question the codebase, the docs or the memory can answer, answer it yourself and note the source — never ask it.
2. **Build the decision tree.** List the open decisions, each with its branches: data model and formats, API / CLI signatures, error handling and exit codes, edge cases the request implies (empty input, duplicates, limits, concurrency, encoding), performance and size limits, compatibility, what is out of scope. Order by dependency (a decision that changes others goes first) and then by cost of getting it wrong.
3. **Grill, one decision at a time.** For each open decision ask one question with your **recommended answer first** and why, 2–4 concrete options, and the consequence of each. Use the structured question tool when there is one (`env.mjs --get questions`): Claude Code `AskUserQuestion`, Antigravity `ask_question`, Codex `request_user_input`; otherwise numbered options in the chat. Independent questions may be batched (≤ 4 per call); a question whose options depend on an earlier answer waits for it. Push back when an answer conflicts with an earlier one or with the code ("you chose X for R2, but `foo.ts` already does Y — which wins?"). Stop when every branch that changes the work is decided — not when the user gets tired: if they say "you decide", take your recommendation and mark it `(assumed, delegated)`.
4. **Distill.** Each decision becomes a requirement, an out-of-scope line or an assumption in `SPEC.md`, and every requirement has a verifiable criterion in `DONE.md`. Log each decision and its why in `LOG.md` (`scripts/telemetry.mjs --decision … --rationale …` writes it in one consistent shape).
5. **Post hook, if configured** (`references/optional.md`). `node {baseDir}/scripts/hook.mjs run post_grill_me <state_dir>` — if it answers `invoke_skill` (e.g. `my-plan-review`), run that skill on the contract now and fold its findings into `SPEC.md` / `DONE.md`. Do it before the approval: the contract is sealed at the gate.
6. **Close the gate.** The rule of step 4 holds at every gate, interview or not: a free-text answer that changes the approach gets the new reading restated and the questions that depend on it before approval. Show the contract summary once and get the approval (plus budget, hook and the other gate questions of SKILL.md phase 1). `gate: approved` in `STATE.md`; the next `usage.mjs --check` seals the contract (`guard.mjs`).

A decision the user confirms that applies beyond this task ("we always use NodeNext") is a candidate Standing Decision for memory at phase 6.
