# Project memory guide

`.ai/long-run-memory.md` carries what one long run learned into the next one in the same project. Without it, every run rediscovers how to run the tests, re-asks decisions the user already made, and falls into the same pitfalls.

Memory is **project knowledge**, not a task log. The task log is `.longrun/LOG.md` (and the archive); memory keeps only what stays true across tasks.

## Structure

The entries below are **illustrative** (a PHP/TypeScript project) — never copy them into a project's memory; `manage-memory.sh` refuses them.

```markdown
# Long Run Memory

## Project Commands
- test: `composer test` (needs `docker compose up -d db` first)
- typecheck: `vendor/bin/phpstan analyse --memory-limit=1G`

## Conventions & Constraints
- Money is always handled in integer cents; never float.
- New endpoints go through the Action classes in app/Actions, never in controllers.

## Standing Decisions
- Interest rates are monthly fractions (0.0199 = 1.99%) — decided by the user, 2026-11-15.
- The last installment absorbs the rounding residue.

## Known Pitfalls
- TypeScript 7 rejects `module: CommonJS` + `moduleResolution: Node10` (TS5108/TS5110); use NodeNext.
- Legacy payroll CSVs may contain an unclosed quote in a bad line — parse line by line, csv.reader swallows the following rows.

## Run History
- 2026-11-15 · consignado-lib · DONE · 6/6 criteria · 2h10 · 1.9M tok
```

| Section | What goes in | What does not |
|---|---|---|
| Project Commands | how to run test/lint/build/typecheck, required services, flags that matter | one-off commands for a single task |
| Conventions & Constraints | rules of the codebase the user stated or the project enforces | your own style preferences |
| Standing Decisions | decisions the **user** made at a gate that apply beyond this task | decisions you assumed without a gate (they stay in the run's SPEC until the user confirms) |
| Known Pitfalls | environment or domain traps that cost a rework cycle | ordinary bugs fixed in this task |
| Run History | one line per run: date · slug · status · passed/total · `usage.mjs --oneline` | details (they live in `.longrun/archive/<timestamp>-<slug>/`) |

## Lifecycle

1. **Phase 0** — `bash {baseDir}/scripts/read-memory.sh`. Use Project Commands for the "Nothing broken" criteria, Conventions as constraints in SPEC, Standing Decisions as confirmed assumptions (do not ask them again at the gate), Known Pitfalls as risks in PLAN.
2. **During the run** — nothing is written to memory; everything goes to `LOG.md`.
3. **Phase 6** — pick the durable learnings from the run (usually 0–3 lines) and, if `memory.auto_update: true`, write them; otherwise list them in the report as suggestions. Always add the Run History line — its time and tokens are what the next gate uses to suggest a budget for a similar run.
4. **The user asks** ("remember that…", "forget the rule about…", "clean up the memory") — use the scripts below.

A memory entry that contradicts what you find in the code is stale: trust the code, fix the entry (`--replace`) and say so in the report.

## Scripts

```bash
bash {baseDir}/scripts/read-memory.sh
bash {baseDir}/scripts/write-memory.sh -s "Known Pitfalls" -e "pnpm 9 needs --frozen-lockfile in CI"
bash {baseDir}/scripts/manage-memory.sh --replace "phpstan analyse" --with "test: vendor/bin/phpstan analyse --memory-limit=1G"
bash {baseDir}/scripts/manage-memory.sh --remove "old rule"
bash {baseDir}/scripts/manage-memory.sh --compact     # deduplicate
bash {baseDir}/scripts/manage-memory.sh --stats
```

Keep it short: when it passes ~60 lines, compact it — merge overlapping entries and trim Run History to the last ~15 runs.
