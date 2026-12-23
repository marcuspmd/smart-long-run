# Goal mode (`/long-run <task>`)

"Run this until it is fully achieved, I am not watching." Goal mode is the normal flow with continuity secured first and the gate kept short. It is the skill's own protocol in every agent; `bash {baseDir}/scripts/install-commands.sh` exposes it as `/long-run` in Claude Code and Gemini CLI (in Claude Code, `/smart-long-run goal <task>` needs nothing installed).

Triggers: `/long-run <task>`, "toca sozinho até ficar pronto", "roda até o fim", "run this to completion", "vou sair", a big task handed over for an overnight run. A user who types `/goal <something>` in an agent without such a command means this.

> Claude Code has a built-in `/goal <condition>`. It is not this: it asks a small model, after each turn, whether the condition holds, judging from the conversation only. This protocol verifies against `DONE.md` with commands, an independent verifier and the integrity check. See `environments.md`.

## What goal mode changes in the normal flow

The phases are the normal ones (SKILL.md). Goal mode fixes four things up front:

1. **Continuity is secured before the work starts.** `node {baseDir}/scripts/env.mjs --get continuity` says whether the stop hook is installed (Claude Code, Gemini CLI, Antigravity, Codex). If not, ask at the gate — it is the user's configuration — and on yes run `bash {baseDir}/scripts/install-hook.sh`; a new session may be needed for it to load. Without a hook (other agents, or the user said no) rule 3 is all there is; if the session ends anyway, the next one resumes with "continua de onde parou".
2. **One short gate, then silence.** Recon first, then one round of only the questions that change the work, plus the budget (the default is 4h / 10M tokens) and the hook question. If the user said they are leaving, or does not answer: `gate: assumed`, assumptions marked `(assumed, no gate)`, criteria `(provisional)`, the default budget — never stall.
3. **Never end a turn while `status: IN_PROGRESS`.** After each step: `plan.mjs done` (it updates `STATE.md` and prints the budget check), pick the next step, keep going. No progress messages, no "should I continue?". The one exception: while subagents run, where a finished one wakes you (`env.mjs --get wake`). A turn ends only on a final status — `DONE`, `PARTIAL`, `BLOCKED`, `PAUSED` (budget) — or `WAITING_USER` for an irreversible step (delete data, publish, push, message people, spend money, production, system installs). Before `WAITING_USER`: prepare the step, mark its criterion `[?]`, and finish every criterion that does not depend on it — one decision found in the first hour must not cost the rest of the night. The stop hook sends you back twice when such criteria are still open.
4. **The report is the only output that matters.** It opens with the status line and the assumptions / provisional criteria the user must validate.

Record the mode in `LOG.md`: `goal mode — continuity: <stop hook | protocol only>`. With `gate: assumed` and `protocol only`, `report.mjs` opens the report with that line, so the user knows nothing held the session while they were away. The hook is best installed once, at `/smart-long-run init` (question 7): then a run started with "vou sair" has it without asking.

## Done means done

Goal mode does not lower the bar to finish faster or raise it to never finish: DONE needs every criterion `[x]` with evidence, the independent verifier and a clean `guard.mjs check`; when the round limit or the budget is reached, the honest BLOCKED / PAUSED report *is* the achieved end state.
