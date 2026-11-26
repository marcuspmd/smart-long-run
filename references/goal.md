# Goal mode (`/goal <task>`)

"Run this until it is fully achieved, I am not watching." In **Antigravity** the native `/goal` command does this; `python3 {baseDir}/scripts/env.py` says which one to use. Everywhere else (Claude Code, Gemini CLI, Claude app, other agents) this protocol is the `/goal` — same result, built from the skill's own parts. `bash {baseDir}/scripts/install-commands.sh` exposes it as a `/goal` slash command in Claude Code and Gemini CLI.

Triggers: `/goal <task>`, "toca sozinho até ficar pronto", "roda até o fim", "run this to completion", "vou sair", a big task handed over for an overnight run.

## What goal mode changes in the normal flow

The phases are the normal ones (SKILL.md). Goal mode only fixes four things up front:

1. **Continuity is secured before the work starts** — the agent must not be able to end its turn with criteria open:
   - **Antigravity, native `/goal`**: invoke it with the task (`/goal <task, as the user wrote it>`), then follow the skill inside it.
   - **Claude Code**: the Stop hook is the engine. `env.py --get continuity` says whether it is installed; if not, ask at the gate (it is the user's settings) and, on yes, `bash {baseDir}/scripts/install-hook.sh`. Without it, rely on rule 3 below.
   - **Gemini CLI / other agents**: no hook. Continuity = rule 3 + the state files; if the session ends anyway, the next one resumes with "continua de onde parou".
   - **Claude app**: if the task outlives the session and the user agreed, schedule a continuation that reads `.longrun/STATE.md` (see `environments.md`).
2. **One short gate, then silence.** Recon first, then one round of only the questions that change the work, plus the budget (time/tokens) and the hook question above. If the user said they are leaving, or does not answer: `gate: assumed`, assumptions marked `(assumed, no gate)`, criteria `(provisional)` — never stall.
3. **Never end a turn while `status: IN_PROGRESS`.** After each step: update `STATE.md`, `usage.py --check`, pick the next step, keep going. No progress messages, no "should I continue?". A turn ends only on a final status — `DONE`, `PARTIAL`, `BLOCKED`, `PAUSED` (budget) — or `WAITING_USER` for an irreversible decision (delete data, publish, spend money, production).
4. **The report is the only output that matters.** It opens with the status line and the assumptions/provisional criteria the user must validate.

Record the mode: `python3 {baseDir}/scripts/telemetry.py <state_dir> --event goal --decision "goal mode (<native|skill>)" --rationale "<continuity mechanism>"`.

## Done means done

Goal mode does not lower the bar to finish faster or raise it to never finish: DONE needs every criterion `[x]` with evidence and the independent verifier; when the round limit or the budget is reached, the honest BLOCKED / PAUSED report *is* the achieved end state.
