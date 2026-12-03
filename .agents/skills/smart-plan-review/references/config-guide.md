# Plan Review Configuration Guide

This guide details configuration options for `smart-plan-review`.

Configuration allows teams to establish architectural constraints, set blast radius thresholds, enforce mandatory review lenses, and customize rules without modifying the skill itself.

## File Locations

Configuration is discovered in the following order:

1. **CLI override**: `--config <path>`
2. **Project config**:
   - `.ai/plan-review.yml`
   - `.ai/plan-review.yaml`
   - `.ai/plan.yml`
   - `.ai/plan.yaml`
   - `.ai/review.yml` (shared with `smart-code-review`)
3. **Global config**:
   - `~/.ai/plan-review.yml`
   - `~/.ai/plan-review.yaml`
   - `~/.ai/review.yml`

When both global and project configurations exist, `load-config.sh` outputs both with labeled headers. The AI agent applies the following merge rules:
- **Scalars** (`language`, `strictness`, `auto_update`): Project wins.
- **Lists** (`mandatory_lenses`, `priorities`, `ignore_patterns`, `custom_rules`, `extra_skills`): Additive (global items first, followed by project items, deduplicated).
- **Thresholds**: Project overrides global values.

---

## Configuration Schema

```yaml
# .ai/plan-review.yml

# Language for review reports (e.g., "en", "pt-BR", "es")
# Defaults to repository language conventions or user prompt language
language: "pt-BR"

# Strictness level: "standard" | "strict" | "lenient"
# - standard: Blocker on unrequested R2/R3, warning on minor scope inflation
# - strict: Blocker on ANY unrequested artifact (zero tolerance for YAGNI)
# - lenient: Flags R3 as blockers; treats R2 as reservations
strictness: "standard"

# Maximum number of findings in final report (hard ceiling is 6)
max_findings: 6

# Blast Radius constraints
thresholds:
  # Maximum allowed unrequested artifacts before instant REJECTED verdict
  max_unrequested_artifacts: 0
  # Automatically flag any plan introducing R3 (DB schema / external contract) as requiring human sign-off
  r3_requires_human_approval: true
  # Maximum allowed total proposed artifacts for a single plan
  max_complexity_budget: 12

# Mandatory lenses that must always execute
mandatory_lenses:
  - product
  - architect
  - yagni
  - data_ops
  - qa

# Review priorities (order of emphasis)
priorities:
  - "Eliminate phantom abstractions and premature generalization"
  - "Verify all claims against real codebase files and schema"
  - "Ensure zero-downtime compatibility for all database changes"
  - "Require observable criteria for test-first development"

# Ignore patterns (plans or directories excluded from automatic detection)
ignore_patterns:
  - "docs/archive/**"
  - "**/drafts/**"
  - "experiments/**"

# Persistent Memory Settings
memory:
  file: ".ai/plan-memory.md"
  # If true, auto-proposes and persists accepted patterns with user confirmation
  auto_update: false

# Project-specific guidelines in Markdown
rules_file: ".ai/plan-rules.md"

# Peer skill discovery paths (tools.extra_skills)
extra_skills:
  - "~/.custom-skills"
  - ".team-skills"

# MCP tool integrations for post-review actions
mcps:
  - server: "linear"
    use_for: ["create_issue"]
    auto_post: false
  - server: "github"
    use_for: ["add_issue_comment", "create_issue"]
    auto_post: false
```

---

## Freeform Project Rules (`.ai/plan-rules.md`)

In addition to YAML configuration, teams can define freeform architectural constraints in `.ai/plan-rules.md`:

```markdown
# Team Architectural Constraints for Plans

1. **No Shared Ports for Single Adapters**: Never create an interface in `core/ports` unless at least two active implementations exist in the repository today.
2. **Transactional Outbox**: All domain events destined for Kafka must use the existing Outbox table (`events_outbox`), never direct socket publishing from service methods.
3. **Soft Deletes Prohibited**: Do not propose `is_deleted` or `deleted_at` columns. Use explicit archive tables or event tombstoning per ADR-008.
4. **FastAPI Dependencies**: Always inject repositories via `Depends(get_repository)`, never instantiate inside router handlers.
```

When `.ai/plan-rules.md` is present, the **System Architect** and **Minimalist** lenses enforce these constraints as `BLOCKER` criteria.

