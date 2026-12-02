# Tests and evals

[← README](../README.md) · [Architecture](architecture.md)

Three ways to see what a change does, from seconds to minutes — none of them needs an hour-long run.

**Simulated runs** (`evals/simulate.mjs`, ~8 s for all) — a scripted agent drives the real scripts and hooks end to end with no model: `plan.mjs` draft/start/done, file writes through `edit-guard.mjs` in each agent's own PreToolUse payload, subagents and verifiers written as that agent's real transcript files, `verify.mjs`, `verification.mjs`, `report.mjs` and the stop hook in its Stop payload — on Claude Code, Antigravity, Codex and Gemini CLI. Besides the happy path, the scenarios replay what real runs did wrong: the main session doing the parallel steps itself, a self-check at the end, a verifier round with no verifier, repeated `start`/`done`, the contract sealed before the gate, hooks from an older version without the edit guard.

```bash
node evals/simulate.mjs                       # every scenario × every agent, one line each
node evals/simulate.mjs self-check-at-the-end --agent antigravity --verbose   # what the skill answered at each step
node evals/simulate.mjs --list
SIM_SCRIPTS=/path/to/other/checkout/scripts node evals/simulate.mjs           # the same scenarios against another version
```

**Audit a real run** (`scripts/audit.mjs`, < 1 s) — applies the current rules to a run already done or still going, from its files and its agent's transcripts: the subagent behind every `by: subagent` step, who judged each verification round, repeated LOG entries, the lock against the gate, and whether the stop hook would accept DONE (and every reason it would not). Read-only. Change a script, audit the same run again.

```bash
node scripts/audit.mjs .longrun/web-admin     # one run (exit 3 when a DONE run would be held)
node scripts/audit.mjs --all --json
```

**Script tests** (Node.js built-in runner, no dependencies) — the simulated runs included: session ownership, the stop hook's protocol for each agent, the token readers, who really did each step and judged each round (subagents matched from the transcripts), the integrity guard, budgets, installers.

```bash
node --test tests/*.test.mjs
```

**Evals** — `evals/` has 14 cases, among them the five the skill was developed with (TypeScript payroll-loan library, MCU comparison document, payroll CSV report with buried requirements, resuming a half-done task with a hidden regression, fixing a parser without touching its tests), what the name promises — resuming after a session died (and left a test switched off), pausing on the budget, resuming a paused run, working next to another session's run — and parallel work by subagents (`four-subagents-in-parallel`, `independent-criteria-in-parallel`, the short `parallel-smoke`).

`cart-rules-buried-override` is the case built to show where the skill should matter: the existing suite is already green on the buggy code ("deixa a suíte passando" proves nothing), the rules live in an attached `REGRAS.md`, and one of them is overridden in the middle of the request. Every rule is checked by a hidden deterministic grader.

**Graders.** Prefer `type: command` — a shell check run in the workspace after the agent (pass = exit 0, optional `expect` regex on stdout): deterministic, and it tests inputs the agent never saw. `llm` graders are for what a program cannot decide (a message, a document's argument); they take the majority of `--judge-votes` (default 3) and see files up to 25 KB each. A rubric must only demand what the request asks: a grader that checks an example the user never gave measures luck, not the skill. The report also shows **Skill used** — a with-skill run where the agent never loaded the skill is a baseline run, and those turn rows into ties by construction.

`parallel-smoke` is the short one with a real agent (a few minutes): three tiny independent modules, so a run still goes through every mechanism — a parallel stage by subagents, a verifier round, the report — and graders of `type: audit` check what `audit.mjs` says about it (steps confirmed, an independent closing round, no repeated entries, DONE accepted).

```bash
node evals/run.mjs parallel-smoke --agent agy  # Antigravity, ~5 min
node evals/run.mjs parallel-smoke --arms with  # Claude Code
node evals/run.mjs
node evals/run.mjs --runs 3 --model auto
node evals/run.mjs <case> --agent agy    # Antigravity (with-skill only — it cannot unload an installed skill)
```

Read it plainly (details: [`evals/RESULTS-claude-code.md`](../evals/RESULTS-claude-code.md)):

- **Triggering was the hidden variable.** Up to 1.3.0 the with-skill arm almost never used the skill on these prompts (0 of 8 runs created a run), so earlier "with vs without" rows were baseline vs baseline. With the current description it is used in every run.
- **Where it changes the outcome:** an edge case the request only hints at. A malformed line with an unclosed quote (`folha-report-buried-requirements`) is handled in 8 of 9 runs with the skill and 0 of 11 without — the rule that every case named in the request gets its own check, with a nasty variant.
- **Where it does not:** when the rules are all written down (`cart-rules-buried-override`, `ts-consignado-simulator`) or the task is a document (`mcu-comparison-document`), a current model gets them right alone; the skill costs 4–10× the time and 4–9× the money for the same score.
- **What it adds beyond outcome graders:** a budget that actually stops the run, state another session picks up, a record of what was verified, shortcuts that show up in the report, sessions that do not collide.
- **Not shown by any eval here:** multi-hour runs, context compaction mid-run, work spread over days, weaker models. Until those are measured, treat the skill as guarantees for unattended work plus a better net for hidden edge cases — not a general quality gain.
