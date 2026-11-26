# Budget, models and machine load

Three controls for long unattended runs: **how much** they may spend (time / tokens, with an honest log of what was spent), **which model** does each delegated piece, and **how much runs at once** so the machine stays usable.

---

## 1. Usage log and budget

### What is measured — `scripts/usage.py`

| Measure                        | Definition                                                                                                                                                                                            |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Tokens** (the budget metric) | input + output + cache writes, summed over the main session **and every subagent**. Cache reads are shown apart and not counted: in a long session they dominate and mostly re-read the same context. |
| **Active time**                | sum of the gaps between transcript events, dropping gaps over 15 min — waiting at the gate or the night between two sessions does not count.                                                          |
| **Wall clock**                 | from `started` (STATE.md) to now, or to the end of a finished run. Used as active time when there are no transcripts.                                                                                 |

Source, in Claude Code: the transcripts under `~/.claude/projects/<slug>/` (or `$CLAUDE_CONFIG_DIR/projects/`) — `<session>.jsonl` plus `<session>/subagents/agent-*.jsonl`, deduplicated by message id, only entries since `started`. Sessions are registered in `.longrun/usage.json` by every checkpoint (`CLAUDE_CODE_SESSION_ID`) and by the Stop hook (its payload), so a run that spans several sessions is summed across them. The numbers stay within a few percent of Claude Code's own cost counter — they leave out its side calls (session titles, suggestions), which never reach the transcript.

Elsewhere (Claude app, other agents): time only (wall clock); tokens are `n/a` and a token limit cannot be enforced — say so at the gate.

### Checkpoints — what writes the log

Every `usage.py` call except `--json` is a checkpoint: it registers the session, takes a snapshot when `phase` changed (→ per-phase table), marks the end of a finished run, and appends to `LOG.md`:

```markdown
## 2026-11-15 15:05 — usage: execution → verification

Total so far: 1h12 active · 1.3M tok.

## 2026-11-15 16:40 — BUDGET WARN

active 2h31/3h (84%) · tokens 1.9M/5M (38%). Wrap up: finish the current task, start no new milestone, verify what exists and write the report.
```

So: **change `phase` in STATE.md first, then run the check** — the work that follows is booked to the new phase.

| Command               | When                                                                                       |
| --------------------- | ------------------------------------------------------------------------------------------ | ---- | -------- | --------- |
| `usage.py --check`    | after every step (Golden rule) — one line: `budget: OK                                     | WARN | EXCEEDED | NONE — …` |
| `usage.py`            | when the user asks "how much did it spend?"                                                |
| `usage.py --markdown` | phase 6 → the `## Usage` section of REPORT.md (totals, per phase, per model, per subagent) |
| `usage.py --oneline`  | phase 6 → the memory Run History line (`2h10 · 1.9M tok`)                                  |

### Limits

| Where          | Keys                                                                | Formats                                                                           |
| -------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Config default | `limits.max_duration`, `limits.max_tokens`, `limits.budget_warn_at` | `"90m"`, `"3h"`, `"1h30m"`, `45` (= minutes) · `"500k"`, `"5M"` · `""`/`0` = none |
| The run (wins) | STATE.md `budget_time`, `budget_tokens` (`none` = no limit)         | same                                                                              |

`new-run.sh` copies the config default into STATE.md; the **gate** confirms or changes it. Suggest a value from the memory Run History (similar runs and what they cost) instead of a round number; with no history, offer "no limit" first unless the user mentioned one.

### What happens at each level

| Status        | Meaning                                 | What to do                                                                                                                                                                                                                                                          |
| ------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NONE` / `OK` | no limit / under `budget_warn_at` (0.8) | continue                                                                                                                                                                                                                                                            |
| `WARN`        | ≥ 80% of a limit                        | **wrap-up mode**: finish the current task, start no new milestone, run the verification of what exists, prepare the report. Prefer finishing fewer criteria fully over many half-done.                                                                              |
| `EXCEEDED`    | ≥ 100%                                  | **pause at the next clean point**: STATE.md `status: PAUSED`, `stop_reason: time_limit` or `token_limit`, a precise "Next step"; REPORT.md with status PAUSED, what is done / open, the Usage block and a suggested budget for the rest. Do not start anything new. |

`PAUSED` is not a final verdict: the Stop hook lets Claude stop, `new-run.sh` treats it as unfinished (resume or `--force`), and the report says how to resume.

**Resuming a PAUSED run** (phase 0): confirm the new budget with the user — the default is another window of the same size — then set `status: IN_PROGRESS`, `stop_reason: none`, `budget_since: <now>` and the new `budget_time` / `budget_tokens`. The budget counts from `budget_since`; the Usage block still reports the whole run since `started`.

### Enforcement and its limit

- The agent checks after every step; the Claude Code **Stop hook** checks at every turn end: over budget and still `IN_PROGRESS`, it blocks (at most twice) with the instruction to pause, then lets Claude stop. At `WARN` it adds the wrap-up instruction to its usual "continue" message.
- Checks happen **between steps**, so a run can overshoot by up to one step (a long subagent, a slow test suite). For a tight limit, keep steps short and leave margin.

---

## 2. Model per task

Before **every** subagent spawn, classify the task and pass the model from config explicitly — never let a subagent silently inherit the main session's (usually most expensive) model.

| Class        | Examples                                                                                                                                        | Default (`models.*`) | Antigravity `Model` |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | ------------------- |
| `explore`    | locate files/functions, read and summarize docs or logs, "where is X used?", inventory a folder                                                 | `flash-lite`         | `flash_lite`        |
| `mechanical` | renames, formatting, boilerplate from a clear template, run a command and report the output, update many call sites the same way                | `flash-lite`         | `flash_lite`        |
| `implement`  | code or write a section against a clear spec and tests; ordinary bug fixes                                                                      | `flash`              | `flash`             |
| `complex`    | architecture or data-model decisions, hard debugging (no reproducible cause yet), the retry after a CHANGE OF APPROACH, security-sensitive code | `pro`                | `pro`               |
| `verifier`   | the independent verifier of phase 4                                                                                                             | `pro`                | `pro`               |

In **Antigravity / Gemini CLI**, pass `Model` explicitly in `invoke_subagent(TypeName="self"|"research", Role="...", Model="flash_lite"|"flash"|"pro", Prompt="...")`. When config has `"inherit"`, pass `Model="inherit"`. Subagents run in the background; the system notifies reactively on finish.

Rules:

- **Log every spawn** in `LOG.md` with class, model and the reason when it is not obvious:
  `## 2026-11-15 14:05 — spawn (explore → flash-lite): map the payment module`
- **Escalate one level** when a subagent's result is wrong, shallow or ignores the instructions (flash-lite → flash → pro), and log it: `spawn (implement → pro, escalated from flash): … — flash missed the rounding rule`. Do not escalate preemptively "to be safe".
- After a CHANGE OF APPROACH, delegated work on that criterion uses `complex`.
- The verifier is never weaker than the model that did the work.
- Do not delegate tiny things: a spawn costs a fresh context. A two-line edit or one grep is cheaper in the main session.
- The main session's model is the user's choice — never change it; if the whole run is mechanical, you may mention at the gate that a cheaper main model would do.
- `"inherit"` in config = omit the `model` parameter. Environments without model choice: log `model: n/a`.

---

## 3. Machine load — do not freeze the computer

- **Before a parallel batch**, run `python3 {baseDir}/scripts/resources.py`: it prints `parallel: N` (`limits.max_parallel_agents`, default 2, lowered to 1 when load ≥ 70% per CPU or free memory < 20%) and `heavy: ok | wait`.
- **Never more than N subagents running at once.** Background subagents count until their completion notification arrives — wait for it before launching the next one.
- **Heavy commands one at a time**: full test suite, build, docker / compose, e2e / browsers, dependency installs, compilers. Never two at once, and never while a parallel subagent may be running one — subagents launched together should be read-only or light, with at most one allowed to run heavy commands. `heavy: wait` → let the running one finish first.
- **Scope during the loop**: run the module's tests while working; the full suite at milestone ends and in verification. Cap test-runner parallelism when the project allows it (`--maxWorkers=50%`, `pytest -n 2`, `--parallel 2`) and record the flag in memory (Project Commands).
- **No watchers** (`--watch`, dev servers left running) unless the task needs them. A background process you start (`… &`): note its PID in `LOG.md`, stop it when the step that needed it ends, and check none are left before the report.
