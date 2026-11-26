# Compare — the same request with and without the skill

`/smart-long-run compare "<request>"` runs the request twice on the user's repository — once with this skill, once without — and reports which result is better. It answers "does the skill pay off on *my* work?". It is not a long run: no `.longrun/` run, no contract, no gate.

Claude Code only (the `claude` CLI must be on `PATH`). In another agent, say so and stop.

## What the script does

`node {baseDir}/scripts/compare.mjs "<request>" [options]` does all of the work:

1. Creates two git worktrees of the base commit, on local branches `slr-compare/<id>/with` and `…/without`. The user's checkout, branch and uncommitted changes are never touched. Uncommitted changes are **not** part of the comparison (the report warns about them).
2. Runs `--setup` in each worktree. Gitignored things like `node_modules` or `.env` are not in a worktree.
3. Runs both arms headless (`claude -p`) in parallel. They get the same model, tools, budget and a note that nobody will answer questions. The "with" arm gets the stop hook, this checkout of the skill and "use the skill". The "without" arm runs without user-level settings or plugins. A skill copy or hook versioned in the repo is removed from that worktree for the run.
4. Commits each arm's work on its branch (local, never pushed), then runs the test command in each worktree.
5. A judge model compares the two diffs, test results and final messages **blind**. It sees them as A and B in random order, with every mention of the skill redacted, and scores each from 0 to 10, requirement by requirement.
6. Writes `<repo>/.longrun-compare/<id>/COMPARE.md`, `results.json`, `with.diff` and `without.diff`, and git-excludes that folder. It removes the worktrees and keeps the branches.

| Option | Default | |
|---|---|---|
| `--test CMD` / `none` | detected (`npm test`, `pytest`, `go test ./...`, `cargo test`, `composer test`, `make test`…) | the objective check; without it only the judge decides |
| `--setup CMD` | none | e.g. `npm ci`, `composer install`, `cp ../app/.env .env` |
| `--model M` | `sonnet` | the model of both arms |
| `--judge-model M` / `none` | `sonnet` | `opus` for a stricter verdict on a big diff |
| `--budget-usd X` · `--timeout S` · `--max-turns N` | 10 · 7200 · 300 | per arm; the same for both |
| `--base REF` | `HEAD` | the commit both arms start from |
| `--sequential` | off | when the two runs would collide (the same port, database or container) |
| `--keep` | off | keep the worktrees (their paths are in the output) |
| `--prompt-file F` | | a long request, instead of the argument |

## What you do

1. **Prepare the command, without asking.** Use the request exactly as the user wrote it: do not improve it, since both arms must get the same text. Take the test command from memory (Project Commands) or the project files. Use a setup when the project needs installed dependencies or an env file to build or test. Use `--sequential` when tests or the app use a fixed port, a shared database or docker.
2. **Tell the user in one short message** what will run: the base commit, the test command, the budget per arm, the worst-case total cost (2 × budget plus the judge), and that the arms run on the real machine (anything they touch outside the repo — a local database, a docker container — is real). Then start it. Ask only if the base has no commit, or if the request is irreversible outside the repo (deploy, publishing, a production database). In that case, ask before running it twice.
3. **Run it in the background.** Arms often take longer than one foreground command may last. Wait for it to finish; do not poll.
4. **Read `COMPARE.md` and answer in the user's language**:
   - the winner and the scores;
   - tests in each arm;
   - time and cost;
   - the requirements that differ;
   - the report's path and the two branches.

   Put the warnings first. If the "without" arm also used the skill, the comparison is invalid: say so and say why (the skill is installed for the user outside the plugin system).
5. One run is a sample. A close result (within about 1 point, or the same test outcome) is noise. Offer to run it again before drawing a conclusion. Do not delete the branches; tell the user how to (`git branch -D …`, at the end of `COMPARE.md`).
