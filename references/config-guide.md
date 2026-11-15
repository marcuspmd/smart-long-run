# Configuration guide

Configuration lets a team set limits, project commands and extra done criteria once, instead of repeating them in every request.

## File locations

1. **Project**: `.ai/long-run.yml` (or `.yaml`)
2. **Global**: `~/.ai/long-run.yml` (or `.yaml`)

`bash {baseDir}/scripts/load-config.sh` prints both with labeled headers. Merge rules (applied by the agent):

- **Scalars and nested keys** (`language`, `mode`, `limits.*`, `verification.*`, `commands.*`, `state.*`, `git.*`, `memory.*`): project wins, key by key.
- **Lists** (`always_criteria`): additive — global first, then project, deduplicated.

No config → defaults below. Create one with `/smart-long-run init` (agent-guided, see `init-workflow.md`) or `bash scripts/init.sh`.

## Schema

```yaml
# .ai/long-run.yml

# Language of state files, reports and messages. Default: the user's language.
language: "pt-BR"

# auto  → lean for small, clear tasks (≤ ~6 criteria, one session), full otherwise
# lean  → REQUEST, SPEC, DONE, STATE only; one verification round unless something fails
# full  → every file, plan by milestones, commits per milestone (if enabled)
mode: "auto"

limits:
  max_verification_rounds: 5      # full verification rounds before status BLOCKED
  max_failures_per_criterion: 3   # same-criterion failures before a forced change of approach
  max_hook_continues: 30          # Claude Code Stop hook: forced continuations without progress

verification:
  independent_verifier: true      # spawn a verifier subagent when available (else adversarial self-check)
  reread_request: true            # final sentence-by-sentence pass over REQUEST.md against the result

# Project commands → become "Nothing broken" criteria in every run. Empty = not applicable.
commands:
  test: "composer test"
  lint: "vendor/bin/pint --test"
  typecheck: "vendor/bin/phpstan analyse"
  build: ""

# Extra criteria added to every run, verbatim
always_criteria:
  - "No new TODO/FIXME without a ticket reference"
  - "Migrations have a working down()"

state:
  dir: ".longrun"                 # state folder (relative to the project root)
  versioned: true                 # false → add it to .gitignore at the first run
  archive: true                   # finished runs move to <dir>/archive/ when a new run starts

git:
  commit_per_milestone: false     # true → one small commit per milestone (needs permission to commit)

memory:
  file: ".ai/long-run-memory.md"
  auto_update: true               # write durable learnings at the end of each run (false → only suggest them)
```

## Defaults (no config)

| Key | Default |
|---|---|
| `language` | the user's language |
| `mode` | `auto` |
| `limits.max_verification_rounds` | 5 |
| `limits.max_failures_per_criterion` | 3 |
| `limits.max_hook_continues` | 30 |
| `verification.independent_verifier` | true |
| `verification.reread_request` | true |
| `commands.*` | detected from the project at the contract phase |
| `always_criteria` | `[]` |
| `state.dir` / `versioned` / `archive` | `.longrun` / true / true |
| `git.commit_per_milestone` | false |
| `memory.file` / `auto_update` | `.ai/long-run-memory.md` / true |

## Sharing with smart-code-review / smart-plan-review

All three keep their files under `.ai/`. They do not read each other's config, but a long run can end by invoking `smart-code-review` on its diff — add it to `always_criteria` (e.g. `"smart-code-review returns no blocking findings"`).
