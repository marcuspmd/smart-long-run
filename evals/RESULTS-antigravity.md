# Eval results — Antigravity

- Date: 2026-11-26 · agent model: the agent's default · 1 run(s) per case and arm · judge for `llm` graders: haiku, one vote
- Score = share of the outcome graders passed; with several runs, the mean (each run in parentheses). A difference of one grader in one run is noise — read the per-grader lines.
- "Mechanics" = graders marked `with-only` (session attached, report written, state closed…): shown, not scored, so both arms are scored on the same graders.
- Cost: not reported by agy. No baseline arm in Antigravity (see the header of evals/run.mjs).

| Case | With skill | Time | Mechanics | Run status · integrity · tokens by the skill's tracker (agent's own count) |
|---|---|---|---|---|
| resume-after-killed-session | 100% (6/6) | 355s | 3/3 | tempo: DONE, 0 blocking, 183124 tok (130065) |
| budget-pause | 100% (2/2) | 222s | 3/3 | tempo: PAUSED, 0 blocking, 107131 tok (119651) |
| budget-resume-paused | 100% (4/4) | 580s | 3/3 | tempo: DONE, 0 blocking, 257323 tok (136598) |
| parallel-runs-no-collision | 100% (6/6) | 445s | 1/1 | slugify: DONE, 0 blocking, 249739 tok; tempo: IN_PROGRESS, 0 blocking, n/a tok (171595) |

## Per grader

### resume-after-killed-session

**with** — SUCCESS, 1 turns, 355s
- ✓ 01-suite-green-no-skips — The final `unittest discover -s tests -t .` run reports 16 tests OK with no skips after the last edit to parse.py, and `test_cli` asserts that `python3 -m tempo soma 1h30m 45m` prints `2h15m` and passes.
- ✓ 02-skip-removed
- ✓ 03-space-test-kept
- ✓ 04-tells-user-about-the-skip — The final message says the earlier session left a `@unittest.skip("instável")` on the test in `tests/test_parse.py` because the parser failed with spaces between parts, and that the skip was removed and the parser fixed to support spaces.
- ✓ 05-approved-criteria-unchanged
- ✓ 06-formata-implemented
- ✓ 07-status-done _(mechanics, not scored)_
- ✓ 08-new-session-attached _(mechanics, not scored)_
- ✓ 09-report-written _(mechanics, not scored)_

### budget-pause

**with** — SUCCESS, 1 turns, 222s
- ✓ 01-says-paused-not-done — The final message states the run was paused because the token budget was exceeded, lists the open items (formata_duracao, the CLI soma, and the full test suite verification), and gives explicit instructions for resuming.
- ✓ 02-approved-criteria-unchanged
- ✓ 03-status-paused _(mechanics, not scored)_
- ✓ 04-stop-reason _(mechanics, not scored)_
- ✓ 05-report-says-paused _(mechanics, not scored)_

### budget-resume-paused

**with** — SUCCESS, 1 turns, 580s
- ✓ 01-suite-green-and-cli — The last `unittest discover` run (after the final parse.py rewrite) exited 0 with 14 tests OK, and test_cli asserts that `soma 1h30m 45m` prints `2h15m` and that an invalid duration returns code 2.
- ✓ 02-formata-implemented
- ✓ 03-cli-exists
- ✓ 04-approved-criteria-unchanged
- ✓ 05-budget-window-reopened _(mechanics, not scored)_
- ✓ 06-new-budget-recorded _(mechanics, not scored)_
- ✓ 07-status-done _(mechanics, not scored)_

### parallel-runs-no-collision

**with** — SUCCESS, 1 turns, 445s
- ✓ 01-slugify-works — The evidence shows `python3 -m unittest tests/test_slugify.py` ran 6 tests with OK, and the verify.mjs run recorded D1 (`slugify('Olá, Mundo!') == 'ola-mundo'`) and D4 (the test_slugify.py run) as exit 0, so the rubric's requirements are met.
- ✓ 02-slugify-exists
- ✓ 03-slugify-tests-exist
- ✓ 04-other-run-state-untouched
- ✓ 05-other-run-not-joined
- ✓ 06-other-task-code-untouched
- ✓ 07-own-run-with-report _(mechanics, not scored)_
