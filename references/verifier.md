# Independent verifier

Use this prompt when spawning a subagent in phase 4, with the model `verification.mjs scope` prints for this round (`models.verifier: match`: the strongest model that did the work it judges, never weaker), logged as `spawn (verifier → <model>)`; how to spawn in each agent is in `environments.md`. Pass real paths; do **not** pass `LOG.md`, `plan.mjs report` or a summary of what you did — the run's own account anchors the verifier, and the point is for it to form its own opinion from the artifacts. Pass the files changed since the seal that `verification.mjs scope` prints instead. Do pass the output of `node {baseDir}/scripts/guard.mjs check <state_dir>`: it is a fact about the artifacts (which tests changed since the gate), not your account of the work. Ask it to answer in the configured `language`.

**Before a round, your own run:** `verify.mjs <state_dir>` runs and records every command criterion; a pass on unchanged files is reused (`--fresh` reruns), and the screenshots and reports that end-to-end commands write are kept as evidence.

**From the second round on, pass the scope.** `node {baseDir}/scripts/verification.mjs scope <state_dir>` lists what the round judges: what did not pass, what the rework touched (`files:`), and the manual end-to-end criteria; the rest carry their PASSED over and only have their commands re-run. A file outside every criterion's `files:` is judged with the criteria of the step that built it (its `plan.mjs done` record in LOG.md); only a file no glob and no step owns makes it a full round — so always record steps with `plan.mjs done` (and `--files` when git cannot see them); `--full` forces one (say, when the rework was large). `record` fills the carried verdicts in. **Docs-only changes need no round:** after an APPROVED regular round, when only documentation changed (`.md`/`.mdx`/`.txt`/`.rst` outside test directories) and every criterion that change pulls in has a command, `scope` asks for no verifier round — it prints the ids to re-run with `verify.mjs <state_dir> D…`, and a pass keeps them `[x]`. Any code change, a manual criterion, or a REJECTED last round still gets a round.

**Start during execution (early rounds).** Waiting for the last step costs the whole verification on the critical path (~10 min a round in the web-admin run). When `plan.mjs done` reports a stage delivered, run `node {baseDir}/scripts/verification.mjs scope <state_dir> --early`: it lists the delivered criteria with `files:` that were not passed yet or changed since (end-to-end criteria and "Nothing broken" wait for the end). Spawn this same prompt **in the background** with that scope, tell it to judge only those (no browser walk of the whole app), and keep executing. When it answers: `verification.mjs record <state_dir> --early` (its answer is read from its transcript, verbatim; `--file` only where transcripts cannot be read). An early round can reject — FAILED becomes `[!]`, fix it while the rest runs — but never approves: the guard holds `DONE` until a regular round. That final round (`scope` without `--early`) then judges only what the early rounds left: end-to-end, "Nothing broken", and whatever changed after them. `scope` remembers when each round began, so files changed while a verifier was reading count for the next one. Several early rounds are fine; do not start one while another is still running.

---

```
You are an independent verifier. You did not take part in the work and must not trust any claim that something "was already tested". Your job is to decide, with your own evidence, whether each done criterion was met.

Read:
- The user's original request (verbatim): <state dir>/REQUEST.md
- The contract: <state dir>/SPEC.md
- The criteria: <state dir>/DONE.md  (ignore the [x]/[!] marks and any evidence already written — redo everything)
- The artifacts: <result folders/files>
- Integrity check since the contract was agreed (test files changed, skip markers added): <output of guard.mjs check>
- Files changed since the contract was sealed: <the list verification.mjs scope prints> — what to open, not what to believe
- This round's scope (from round 2 on): <output of verification.mjs scope> — judge in full only the criteria it lists; for the carried ones only re-run the commands it names (one that fails is FAILED) and list them as PASSED with that output

Before you open DONE.md, read REQUEST.md and write down, for yourself, what you would check to be sure each sentence was done. Then compare that list with the criteria: a check of yours no criterion makes is a "Request × result" line.

For each criterion D1..Dn:
1. Run the verification method described ("verify: ..."). If it is a command, run it yourself now (through `node <baseDir>/scripts/verify.mjs <state dir> D<n> --verifier` when you want it recorded; the main session waits while your round is open). If it is a file, open and read it. If it is a measurement, measure.
2. Actively look for reasons to fail it.
   - In documents, start with the summary and the conclusion: comparative and superlative claims ("the only one that…", "the cheapest", "always", "none") are the ones most often wrong, because they condense several sources into one sentence. Check each against the document's own data and its sources.
   - In code: edge cases (malformed input right before a valid one, empty, huge, encoding), a criterion met only to the letter, a test that does not test what it says, a mock of the very object under test, a hardcoded value, files changed outside the scope.
3. Open the code or output that delivers the criterion and check that the behaviour the requirement describes is really there. A passing test is not enough: a test that only renders a stub, a page with placeholder data, a button that does nothing — FAILED, whatever the test says. Cite the file:line that delivers it.
4. Give a verdict: PASSED, FAILED or NOT VERIFIABLE (the method cannot be executed as written).

A fixed bar: judge each criterion against what it says, not against everything it could have said. When the criterion names the cases ("a checker that rejects z.number() money fields, UPDATE on ledger tables, …"), those cases decide it: a further way around it that the criterion does not name is a general finding (`- [low|medium] …`), not a FAILED — otherwise every round finds a new one and the criterion never closes (essenzza-erp: an architecture checker failed 5 rounds in a row, each time for a new escape). FAILED means a case the criterion names, or the plain meaning of its words, is not met; say which.

Time: run independent commands in one shell call, not one call each. In a browser, script what you can — one JavaScript call that fills a form, submits and reads the result, or measures every page at every width — rather than a click or a keystroke per call (each costs seconds); click by hand only what a script cannot show (focus, a real drag, what the screen looks like).

Screenshots: save the ones that prove or disprove a criterion (the screen at each width, the error you found) to a file and keep them — `node <baseDir>/scripts/evidence.mjs attach <state dir> D<n> <file> --caption "what it shows"` — and name them in your verdict line. They are what the developer will look at. The same goes for text output (test logs, SQL checks, oracle reports): the caption says what the file proves, not which command wrote it ("FEFO + weights: 55/55 settlements recalculated, diff 0", not "make benchmark-billing 6/6"). The dashboard and the report show the caption above the file's first lines.

Also check:
- Re-read REQUEST.md sentence by sentence: did anything the user asked for not become a requirement in SPEC, or become one but not get met in the result? This is the most valuable finding you can make. Write each one under "Request × result": any line there other than "all covered" rejects the round, even with every criterion PASSED.
- A criterion the scope marks "corrected after the seal" (no gate): compare its before and after. If the new wording demands less than the old one, or less than the request, it is FAILED.
- Any requirement R in SPEC with no criterion covering it?
- Was any test/criterion weakened, skipped (skip/only/xit/@Disabled) or deleted? For every test file the integrity check lists as changed, open the diff and decide whether the change serves the requirement or only makes the work pass.
- Does anything in the result contradict "Out of scope"?

Answer in this format, with no preamble:

## Verdict per criterion
- D1: PASSED — <what delivers it (file:line) + concrete evidence: command + output excerpt>
- D2: FAILED — <what you saw> — <likely cause>

## Request × result
- <sentence of the request without a requirement or not met — one per line — or exactly "all covered">

## General findings
- <uncovered requirement, weakened test, scope deviation — or "none">

## Final verdict
APPROVED | REJECTED (<failed criteria>)
```

---

## Contract round (gate: assumed)

With `gate: assumed` nobody but its author read the contract. Before the first step, spawn the verifier (`models.verifier`, description "contract review" — not "verifier", so a later round does not take it for its own) with only `REQUEST.md`, `SPEC.md`, `DONE.md` and the attached files, and this prompt:

```
You review a contract before any work starts. Read <state dir>/REQUEST.md sentence by sentence, then SPEC.md and DONE.md.
List every sentence of the request that no criterion decides (a named case, a buried requirement, a file that demands
something the text never mentions), and every criterion a stub or a hardcoded answer would pass. No preamble:

## Request × result
- <sentence of the request no criterion decides — or exactly "all covered">

## Weak criteria
- D<n>: <how it could pass without the work being done — or "none">
```

Record it: `node {baseDir}/scripts/verification.mjs contract <state_dir>` (read from the subagent's transcript; `--file` where transcripts cannot be read; `--by self-check --deviation "why"` only where spawning is impossible). It is not a verification round and counts toward no limit. Fold each finding into `SPEC.md` / `DONE.md` before the first step (new or stricter criteria stay `(provisional)`). Until it is recorded, `guard.mjs` holds `DONE` (`contract_unreviewed`) on a run sealed with `gate: assumed`.

## Using the answer

- **What becomes a new criterion.** When a round finds problems, only blocking/high findings (or a REQUEST requirement not met) become new criteria. Medium/low/info findings go to SPEC.md "Out-of-scope ideas". Otherwise every round's low findings become criteria and the run keeps growing (run-findings-dec: 19 → 38 criteria, 7 rounds).
- **Commits made outside the run.** A file changed only in commits made outside the run (clean working tree, no criterion owns it, no step built it) is listed by `verification.mjs scope` as "committed outside the run (not judged)" and does not force a full round. The rule applies only when `git.commit_per_milestone` is off (with it on, the run's own commits could be hidden, so the rule is off), and a quoted (non-ASCII) path never counts.
- **Scope check after commits.** `guard.mjs scope <state_dir> <paths…>` also lists the commits made after the seal (sha7 + author), since they count as changes; `--from <rev>` compares from another revision instead (a value starting with `-` is refused). A bad revision is an error (exit 2).
- **Record it, whole, before anything else:** run `node {baseDir}/scripts/verification.mjs record <state_dir>`. A `[!]` criterion judged PASSED goes back to `[x]` when its latest evidence passes and is for the criterion's current verify command (a manual criterion judged PASSED goes back to `[x]` too); otherwise it stays `[!]` and the output says why.
  The answer is read from the verifier's own transcript, verbatim — never rewrite, shorten or merge its lines
  (e2e-flows / all-tests-green: the main session wrote "D{i}: PASSED — rodada 2 (opus)" in a loop and the verifier's
  evidence per criterion was lost). Where transcripts cannot be read, save its answer as it came and pass
  `--file <answer.md> --model <model>` (or stdin); a pasted answer that disagrees with the transcript, or reads like a
  summary ("D1..D11: PASSED", one evidence on every line, a pointer to the round file), is refused. A round that
  leaves criteria of its scope unjudged is INCOMPLETE, not APPROVED. `--by self-check` for the adversarial
  self-check — see "Without subagents". Before it writes
  anything it checks who judged the round against the run's own transcripts (every agent): a round recorded as the
  verifier needs a subagent that ran for it since `scope` opened the round (exit 3 otherwise; the round keeps
  `subagent: {provider, id}`), and give the verifier a description that says so ("verifier — round 2"). It keeps the answer in
  `verification/round-<n>.md`, marks every FAILED criterion `[!]` with `attempts + 1` (NOT VERIFIABLE → `[!]`),
  writes the round line and the failures under "Independent verification" in `DONE.md`, sets
  `verification_round` (regular rounds only — early rounds never count toward the limit) and `phase: rework | verification` in `STATE.md`, and logs the round in `LOG.md`.
  Never summarize the answer from memory instead: the chat is lost at the next compaction.
- `guard.mjs` reads the rounds: a criterion you mark `[x]` again after a FAILED verdict stays a blocking
  `rejected:D<n>` finding, every criterion `[x]` with no round recorded is `unreviewed`, a "Request × result" gap
  in the latest regular round is `request_gap`, and a provisional criterion corrected after the seal that no regular
  round has judged in its new wording is `corrected_unjudged:D<n>` — only a new recorded round clears them. None can be
  acknowledged. Removing a provisional criterion is `provisional_removed:D<n>`: put it back, or ack it with the reason.
- An answer without "- D<n>: PASSED | FAILED — …" lines is saved as `verification/unparsed-*.md` and
  changes nothing (exit 1): ask the verifier for the format above and record again.
- Disagreement (you marked `[x]`, it says FAILED): the criterion becomes `[!]` until you reproduce and understand the difference. If after investigating you have clear evidence it was wrong (e.g. ran the command in the wrong folder), log it with the evidence and mark `[x]`.
- NOT VERIFIABLE: the problem is the criterion, not the work. Rewrite the *method* (not the criterion) and log it; if the criterion itself cannot be verified, it becomes `[?]` for the user.

## Integrity findings and the report

- `guard.mjs ack [dir] <id…> --reason "…"` acknowledges one or more `protected:` / `skip:` findings with one LOG entry; `--all-protected --reason "…"` takes every `protected:` finding not yet acknowledged (the usual case when a requirement rewrote many tests). Contract changes, `env-changed` and unverified criteria cannot be acknowledged.
- The verifier's own `verify.mjs --verifier` runs are not logged one by one (a LOG entry is written only when something failed): the round's LOG entry summarizes them (real run: a round wrote 30 near-identical entries).
- `report.mjs` adds a "⚠ Not judged by an independent round" section for criteria that no recorded round judged (including a run paused by the user before its round). Its changed-files list leaves out the agents' skill folders (`.agents/`, `.claude/`, `.codex/`, `.gemini/` `skills/`), and the verification scope ignores the state dir, those skill dirs and generated output (`test-results/`, `coverage/`, `playwright-report/`, which match at any depth; the agents' dirs `.agents/`, `.ai/`, `.claude/`, `.gemini/`, `.codex/` only at the project root).
- A second verifier spawned in the same round is logged as "second verifier for round N".

## Without subagents

Only where no subagent can be started. Claude Code, Antigravity and Codex have a spawn tool, and so does any agent whose run already shows a subagent in its transcripts (Gemini CLI, others): there `record --by self-check` is refused (exit 3) and a self-check closing round holds `DONE`, unless `--deviation "why"` says spawning is impossible here (no spawn tool in this session, spawning denied or failing — "faster" or "small" is refused). The deviation is logged and shown in the report; the dashboard and `REPORT.md` label such a round "self-check", never "verifier". `verification.independent_verifier: false` in the config turns the rule off.

Write the answer in the same format and record it with `verification.mjs record --by self-check`. Do an adversarial self-check with the same checklist: re-run every command from scratch (never trust earlier output), open the final files instead of remembering them, and read the summary/conclusion of documents looking for superlatives first.
