# Done criteria

<!-- One line per criterion, exact format (without the leading "Format:"):
Format: - [ ] D1 (R1) — <verifiable criterion> | verify: <command / file / measurement> | attempts: 0
Criteria written without a gate carry "(provisional)" right after the id.
attempts = how many verification rounds this criterion FAILED (passed first time = 0).
Marks: [ ] pending · [x] passed (evidence on the next, indented line) · [!] failed · [?] disputed
A "|" inside the criterion text is fine; fields start at " | verify:" and " | attempts:".
Optional, before attempts: " | after: D3" (needs D3's work first) · " | files: src/x/**" (what its work touches) —
scripts/waves.mjs uses them to run independent criteria in parallel. Not contract: they may change after the gate.
verify: starting with a backticked command (`npm test` exits 0) is run by scripts/verify.mjs and must exit 0;
anything else (open a file, measure) is a manual check. Approved criteria are frozen after the gate. -->

## Task-specific

## Nothing broken
<!-- always_criteria from .ai/long-run.yml and the project's test/lint/build commands go here -->

## Independent verification
<!-- one line per round:
round 1: <date> — verifier (subagent): APPROVED | REJECTED (D2, D5) — <one-line reason>
round 1: <date> — self-check (no subagent): APPROVED | REJECTED (...) — <one-line reason> -->
