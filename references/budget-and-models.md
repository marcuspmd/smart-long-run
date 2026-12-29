# Budget, models and machine load

Three controls for long unattended runs: **how much** they may spend (time / tokens, with an honest log of what was spent), **which model** does each delegated piece, and **how much runs at once** so the machine stays usable.

Every run has a budget: **4h of active time and 10M tokens** unless the config or the gate says otherwise. "No limit" exists, as an explicit choice (`none`).

---

## 1. Usage log and budget

### What is measured — `scripts/usage.mjs`

| Measure | Definition |
|---|---|
| **Tokens** (the budget metric) | uncached input + output (thinking included) + cache writes, summed over the main session **and every subagent**. Cache reads are shown apart and not counted: in a long session they dominate and mostly re-read the same context. The same metric in every agent. |
| **Active time** | sum of the gaps between transcript events, dropping gaps over 15 min — waiting at the gate or the night between two sessions does not count. |
| **Wall clock** | from `started` (STATE.md) to now, or to the end of a finished run. Used as active time when there is no transcript. |

Source: the transcripts of the **sessions attached to the run** (`usage.json`; see "Whose run is it" in `environments.md`) — Claude Code, Gemini CLI, Antigravity and Codex each have a reader in `scripts/providers/`; the field mapping per agent is in `environments.md`. A session that is not attached is never counted, even in the same project. A run that spans several sessions, or several agents, is summed across them. Only entries since `started` count.

In Claude Code the total equals the `usage` of `claude -p --output-format json` for the session (its side calls — session titles, suggestions — never reach the transcript). In Antigravity the totals for a conversation equal the `usage` block of `agy -p --output-format json`, plus the subagent conversations that block leaves out.

A finished run stops counting: the end is the first checkpoint that sees a final status. With the stop hook installed the end moves to the end of that turn, so the report written to the user after the status was set is included; without the hook that last message (a few percent of a short run, noise in a long one) is not. Later turns of the same session are never added.

Elsewhere, or when no transcript of an attached session is found, or when the transcript has no token counts: time only; tokens are `n/a` and a token limit cannot be enforced — say so at the gate.

### Checkpoints — what writes the log

Every `usage.mjs` call except `--json` and `--doctor` is a checkpoint: it takes a snapshot when `phase` changed (→ per-phase table), marks the end of a finished run, and appends to `LOG.md`:

```markdown
## 2026-11-15 15:05 — usage: execution → verification

Total so far: 1h12 active · 1.3M tok.

## 2026-11-15 16:40 — BUDGET WARN

active 2h31/3h (84%) · tokens 1.9M/5M (38%). Wrap up: finish the current task, start no new stage, verify what exists and write the report.
```

So: **change `phase` in STATE.md first, then run the check** — the work that follows is booked to the new phase.

| Command               | When                                                                                       |
| --------------------- | ------------------------------------------------------------------------------------------ |
| `usage.mjs --check`    | after every step — `plan.mjs done` runs it for you (Golden rule); by hand only outside a step. One line: `budget: OK \| WARN \| EXCEEDED \| NONE — …`; also attaches the session that runs it. A warning already shown in the run comes back as one short "still open" line (`--all-warnings` for the full text) |
| `usage.mjs`            | when the user asks "how much did it spend?"                                                |
| `usage.mjs --markdown` | phase 6 → the `## Usage` section of REPORT.md (totals, per phase, per model, per subagent) |
| `usage.mjs --oneline`  | phase 6 → the memory Run History line (`2h10 · 1.9M tok`)                                  |
| `usage.mjs --doctor`   | a number looks wrong → sessions, files read, lines parsed / skipped, calls without token counts |

### Limits

| Where          | Keys                                                                | Formats                                                                           |
| -------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Built-in default | — | `4h` · `10M` |
| Config default | `limits.max_duration`, `limits.max_tokens`, `limits.budget_warn_at` | `"90m"`, `"3h"`, `"1h30m"`, `45` (= minutes) · `"500k"`, `"5M"` · `"none"` / `0` = no limit · `""` or missing = the built-in default |
| The run (wins) | STATE.md `budget_time`, `budget_tokens` (`none` = no limit)         | same                                                                              |

`new-run.sh` writes the config default into STATE.md — or the built-in 4h / 10M when the config has none; the **gate** confirms or changes it. Suggest a value from the memory Run History (similar runs and what they cost) instead of a round number; with no history, offer the default first. "No limit" is always available but never the silent default: without a ceiling the only brake left is the stop hook's continuation limit.

### What happens at each level

| Status        | Meaning                                 | What to do                                                                                                                                                                                                                                                          |
| ------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NONE` / `OK` | no limit / under `budget_warn_at` (0.8) | continue                                                                                                                                                                                                                                                            |
| `WARN`        | ≥ 80% of a limit                        | **wrap-up mode**: finish the current task, start no new stage, run the verification of what exists, prepare the report. Prefer finishing fewer criteria fully over many half-done.                                                                              |
| `EXCEEDED`    | ≥ 100%                                  | **pause at the next clean point**: STATE.md `status: PAUSED`, `stop_reason: time_limit` or `token_limit`, a precise "Next step"; REPORT.md with status PAUSED, what is done / open, the Usage block and a suggested budget for the rest. Do not start anything new. |

`PAUSED` is not a final verdict: the stop hook lets the agent stop, `new-run.sh` treats it as unfinished (resume or `--force`), and the report says how to resume.

**Resuming a PAUSED run** (phase 0): confirm the new budget with the user — the default is another window of the same size — then set `status: IN_PROGRESS`, `stop_reason: none`, `budget_since: <now>` and the new `budget_time` / `budget_tokens`. The budget counts from `budget_since`; the Usage block still reports the whole run since `started`.

### Enforcement and its limit

- The agent checks after every step; the **stop hook** (Claude Code, Gemini CLI, Antigravity, Codex) checks at every turn end: over budget and still `IN_PROGRESS`, it keeps the agent going (at most twice) with the instruction to pause, then sets `PAUSED` itself and lets it stop. At `WARN` it adds the wrap-up instruction to its usual "continue" message.
- Independently of the budget, the hook stops forcing after `limits.max_hook_continues` continuations without progress (30) and `limits.max_hook_continues_total` in all (200).
- Where tokens cannot be measured (no transcript, or a transcript without token counts) the token limit is reported as not enforceable and only the time limit applies.
- Checks happen **between steps**, so a run can overshoot by up to one step (a long subagent, a slow test suite). For a tight limit, keep steps short and leave margin.

---

## 2. Model per task

Before **every** subagent spawn, classify the task and pass the model from config explicitly — never let a subagent silently inherit the main session's (usually most expensive) model.

Defaults per environment (init writes them for the agent chosen there; `node {baseDir}/scripts/env.mjs` shows the value to pass and warns on a mismatch):

| Class | Claude Code (`model`) | Antigravity (`Model`) | Gemini CLI | Codex (`spawn_agent`) | Other |
|---|---|---|---|---|---|
| `explore` | `haiku` | `inherit` | `flash-lite` | `inherit` | `inherit` |
| `mechanical` | `haiku` | `inherit` | `flash-lite` | `inherit` | `inherit` |
| `implement` | `sonnet` | `inherit` | `flash` | `inherit` | `inherit` |
| `complex` | `opus` | `pro` | `pro` | `inherit` | `inherit` |
| `verifier` | `match` | `pro` | `match` | `inherit` | `inherit` |

| Class        | Examples |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `explore`    | locate files/functions, read and summarize docs or logs, "where is X used?", inventory a folder |
| `mechanical` | renames, formatting, boilerplate from a clear template, run a command and report the output, update many call sites the same way |
| `implement`  | code or write a section against a clear spec and tests; ordinary bug fixes |
| `complex`    | architecture or data-model decisions, hard debugging (no reproducible cause yet), the retry after a CHANGE OF APPROACH, security-sensitive code |
| `verifier`   | the independent verifier of phase 4. `match` (default): the strongest model that did the work the round judges, never below `implement` — `verification.mjs scope` prints it and the spawn hook refuses a weaker or stronger one (`verifier-model.mjs`). A fixed model in `models.verifier` wins |

In **Antigravity**, pass `Model` explicitly in `invoke_subagent(TypeName="self"|"research", Role="...", Model="inherit"|"pro", Prompt="...")`. Its tier aliases resolve to the newest model generation, not to the session's model: under a "Gemini 3.8 Flash (Medium)" session, `Model="flash"` ran `gemini-4-hydrogen-tiered-high`, a stronger model than the session's. The log said `implement → flash` while the subagent ran "hydrogen". So `inherit` (the model the user picked) is the default for explore, mechanical and implement, and `pro` is kept for complex work and the verifier. `flash_lite`/`flash` only when you have checked, in the usage report's subagent table, what they run. In **Gemini CLI** the aliases are the CLI's own (`flash-lite`, `flash`, `pro`). Subagents run in the background; the system notifies reactively on finish.

In **Codex**, `spawn_agent` inherits the session's model and Codex's own guidance is to leave `model` unset, so the defaults are `inherit` and the classes are only logged (`spawn (verifier → inherit): …`). Put a model id that `spawn_agent` lists in `models.*` only when the user asks for a cheaper or stronger one.

**Round limit and follow-ups.** `max_rounds` counts the regular verification rounds since the last `follow-up N — reopened` LOG entry (early rounds never count). A follow-up (`references/follow-up.md`) therefore starts with a fresh count; `status.mjs`, `summary.mjs` and `verification.mjs record` show the run total next to it (the report does not) (real run: a follow-up inherited 5/5 and was PARTIAL before it began).

Rules:

- **Log every spawn** in `LOG.md` with class, model and the reason when it is not obvious:
  `## 2026-11-15 14:05 — spawn (explore → flash-lite): map the payment module`
  With the hooks installed (`install-hook.sh`, Claude Code and Codex) `spawn-hook.mjs` writes this line on every
  spawn — put the class in the description (`[implement] T4.1 Monorepo`; a `plan.mjs start` brief already says
  `class implement`) and it is read from there. In Claude Code it also **refuses** a spawn whose model is stronger
  than `models.<class>` — no `model` at all counts as the main session's — and says which one to pass; an
  escalation passes when the description says so (`escalated from sonnet: …`).
  The hook does not log a spawn twice when one is already logged for the same steps, and it auto-starts pending steps (and syncs STATE.md) only for `implement`/`mechanical`/`complex` spawns, only the steps named in the description (`T2.1 …`), and not while the `post_plan` review is pending and the whole plan is still pending. A `spawn refused` entry is not a duplicate, and an escalation with a different model is a new spawn. A second verifier in a round is logged as "second verifier for round N" (not for the agent's own manual log line). `plan.mjs` logs "context handoff skipped" once per reason, not on every call.
- `models.*: auto` (or empty) is this environment's default for the class — `env.mjs` prints the real name to pass.
  Never pass `"auto"` as a model.
- **Escalate one level** when a subagent's result is wrong, shallow or ignores the instructions (haiku → sonnet → opus; flash-lite → flash → pro; Antigravity: inherit → pro), and log it: `spawn (implement → pro, escalated from flash): … — flash missed the rounding rule`. Do not escalate preemptively "to be safe".
- After a CHANGE OF APPROACH, delegated work on that criterion uses `complex`.
- The verifier is never weaker than the model that did the work.
- Do not delegate tiny things: a spawn costs a fresh context. A two-line edit or one grep is cheaper in the main session.
- The main session's model is the user's choice — never change it; if the whole run is mechanical, you may mention at the gate that a cheaper main model would do.
- `"inherit"` in config = omit the `model` parameter. Environments without model choice: log `model: n/a`.

---

### Rate limits (tokens per time window)

A long run with many parallel subagents can hit the provider's rate limit ("usage limit reached, resets at …");
the session then stops until the reset. In the essenzza-erp run that happened while every subagent ran on opus
(`models.*: auto` was passed on literally, so each spawn fell back to the main model). What keeps it away:

- the right model per class (the spawn hook enforces it) — implement on sonnet, explore and mechanical on haiku;
- `limits.max_parallel_agents` within what the plan can use: 6 opus subagents at once spend the window in minutes;
- briefs with `context:` so subagents do not each re-read the repo.

When it happens: nothing is lost — the state is in files. Log it (`log.mjs "rate limit — resets at 14:00"`), and
after the reset say "continua de onde parou". The wait is not active time (`usage.mjs` drops gaps > 15 min), so it
does not eat the time budget.

## 3. Machine load — do not freeze the computer

- **What can run in parallel** comes from `waves.mjs` (`after:` / `files:` in DONE.md, `references/parallel.md`); **how many** from `resources.mjs`.
- **Before a parallel batch**, run `node {baseDir}/scripts/resources.mjs`: it prints `parallel: N` (`limits.max_parallel_agents`, default 2, lowered to 1 when load ≥ 70% per CPU or free memory < 20%) and `heavy: ok | wait`.
- **Never more than N subagents running at once.** Background subagents count until their completion notification arrives — wait for it before launching the next one.
- **Heavy commands one at a time**: full test suite, build, docker / compose, e2e / browsers, dependency installs, compilers. Never two at once, and never while a parallel subagent may be running one — subagents launched together should be read-only or light, with at most one allowed to run heavy commands. `heavy: wait` → let the running one finish first.
- **Scope during the loop**: run the module's tests while working; the full suite at stage ends and in verification. Cap test-runner parallelism when the project allows it (`--maxWorkers=50%`, `pytest -n 2`, `--parallel 2`) and record the flag in memory (Project Commands).
- **No watchers** (`--watch`, dev servers left running) unless the task needs them. A background process you start (`… &`): note its PID in `LOG.md`, stop it when the step that needed it ends, and check none are left before the report.

## What a run really costs: the context

The token budget counts input + output + cache writes. The bill is mostly something else: **every request re-reads the whole context** (cache reads, 0.025×–0.1× the input price on Claude, depending on the model). In billing-e2e-realistic: 396k "tokens", but 22.5M of cache reads; the main session started at 92k before any work (system prompt, tools, MCP servers, skills) and re-read it on every one of its requests. `usage.mjs` and the report show it: **Relative cost** (input-token equivalents, weights in `usage.cost_weights`) and **Context** (read, carried in before any work, share of all context read).

What lowers it, biggest first:

1. **The fixed start.** `node {baseDir}/scripts/footprint.mjs` (or `/smart-long-run footprint` in Claude Code with the prompt hook — answered without a model call) shows, for Claude Code, Codex and Antigravity, what each request carries before any work: the measured first request, the instruction files with their biggest sections, the skill listing, plugins and MCP servers, marked "used here" or not from this project's transcripts — and the command that turns each unused one off for this project (`footprint.mjs disable …`: Claude Code `.claude/settings.local.json`, Codex `.codex/config.toml` in a trusted project, Antigravity `agy … disable`, global). In gia the biggest item was not a plugin but a 38.7k `CLAUDE.md`: move what is not needed on every task into a skill or a doc opened on demand.
2. **Start the run in a fresh session.** Conversation from before the run is carried into it (49k in billing-e2e-realistic): `/clear`, then `/long-run …` or "continua de onde parou".
3. **Long output to a file:** `quiet.mjs <state_dir> -- <cmd>` keeps the full output in `tmp/out/` and gives you the failures and the tail.
4. **Heavy steps in subagents** once the main context passes `limits.handoff_context` (150k): `plan.mjs start` hands the step to one. A subagent pays the fixed start too, so a quick edit stays here with `--by main --deviation "why"`.
5. **Fewer calls.** Batch independent commands in one call; `plan.mjs done` already runs the budget check.
6. **Keep the cache warm.** A model switch, fast mode, most effort changes, a compaction and an idle gap longer than the TTL make the next request write the whole context again (1.25–2× instead of 0.025–0.1×). `usage.mjs` and the report show **Cache misses** (when, which agent, why, extra cost). `--check` warns when the main session switched model, effort or fast mode, and the prompt hook says so on the next prompt after `/model`, `/effort` or `/fast`. What breaks the cache in each agent, its TTL, prices, the sources and the rules: `references/token-economy.md`.
