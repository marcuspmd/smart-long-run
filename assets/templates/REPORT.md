# Report — {{SLUG}}

**Status: DONE | PARTIAL | BLOCKED | PAUSED** — <one sentence>

## ⚠ Assumptions made without a gate / provisional criteria corrected
- <only if any; the user needs to validate these>

<!-- paste the output of: node {baseDir}/scripts/plan.mjs report — every stage and step with what it delivered
(the `done:` summaries) and the files changed since the gate. The report says what was BUILT, not only which tests ran. -->
## What was done

<!-- The runbook: everything a developer needs to see the result working on their machine, in order, as
commands they can paste. One "###" per step (the dashboard turns each into a numbered card with a copy
button). Only the steps this result needs — drop the rest; never "see the README". Typical steps:
prerequisites (versions, services such as Docker/Postgres), install, environment (.env keys — never real
secrets; name where the value comes from), database (migrations, seed), start (each process, with its port),
open it (URLs, demo/test accounts from the seed — never real credentials), run the tests (unit, e2e), and
anything to undo (rollback of a migration). Use the exact commands you ran during verification. -->
## How to run it

### Install
```bash
<command>
```

### Database: migrations and seed
```bash
<command>
```

### Start
```bash
<command>   # → http://localhost:<port>
```

### Open it
- <URL> — log in as <demo account from the seed> to see <what>

### Run the tests
```bash
<command>
```

## Criteria
| # | Criterion | Status | What delivers it (files / behaviour) | Evidence |
|---|---|---|---|---|
| D1 | ... | ✅ | `src/x.ts` — ... | `npm test x` exit 0 |

<!-- paste the output of: node {baseDir}/scripts/evidence.mjs markdown <state_dir> — screenshots, recordings and
e2e reports by criterion (images inline). Paths are relative to the state dir; the dashboard shows them. -->
## Evidence

## Deviations and disputed criteria
- <deviation> — <why>

## Blocker (if any)
- What blocks: ...
- Already tried: ...
- To unblock, I need you to: ...

## Paused (if the budget ran out)
- Limit reached: <time_limit | token_limit> — <used / limit>
- Open: <criteria / tasks still open>
- To resume: say "continua de onde parou"; suggested new budget: <estimate from what is left>

## Result
- Where it is: <files / branch / artifact>
- How to verify: <command or step>

<!-- paste the output of: node {baseDir}/scripts/guard.mjs check --markdown -->
## Integrity

<!-- paste the output of: node {baseDir}/scripts/usage.mjs --markdown -->
## Usage
