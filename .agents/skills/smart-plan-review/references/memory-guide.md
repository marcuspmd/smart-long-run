# Plan Review Memory Guide

Plan Review Memory (`.ai/plan-memory.md`) records persistent architectural decisions, approved design patterns, team conventions, and known false positives across multiple plan review cycles.

Without persistent memory, AI reviewers repeatedly flag the same architectural choices or fail to recognize that the team already made a deliberate trade-off.

---

## Memory File Location

Default: `.ai/plan-memory.md` in the repository root.
Can be shared with `smart-code-review` (`.ai/review-memory.md`) if configured in `.ai/plan-review.yml`.

---

## Memory Structure

The file is organized into 5 standardized sections:

```markdown
# Plan Review Memory

## Architectural Decisions
- ADR-002: Use PostgreSQL JSONB for flexible tenant attributes instead of EAV tables.
- ADR-005: All authentication is handled by SessionContext; no external JWT verification services needed.

## Accepted Scope Patterns
- Allow R2 blast radius for SharedEventEnvelope across microservices.
- Payment gateways always require an isolated Adapter interface even with only 1 consumer today.

## Known Existing Components
- NotificationDispatcher already exists in src/shared/notifications/dispatcher.ts.
- User session context is available in all controller calls via @CurrentUser decorator.

## Project Conventions & Constraints
- Database migrations must strictly follow expand/contract with dual-write phase.
- No ORM business logic inside active database transactions longer than 200ms.

## False Positives & Exceptions
- The 'billing_v2' module intentionally violates strict DDD layering during migration.
```

---

## Managing Memory via CLI

Use `scripts/manage-memory.sh` to update, remove, edit, or compact memory:

```bash
# Add a new decision or pattern
bash scripts/manage-memory.sh --add \
  --section "Architectural Decisions" \
  --entry "ADR-007: Event bus is RabbitMQ only; do not propose Redis PubSub"

# Add via shorthand
bash scripts/write-memory.sh \
  -s "Known Existing Components" \
  -e "TenantResolver exists at src/middleware/tenant.ts"

# Inspect memory statistics
bash scripts/manage-memory.sh --stats

# Remove an outdated rule
bash scripts/manage-memory.sh --remove "ADR-002"

# Replace an existing rule
bash scripts/manage-memory.sh --replace "Redis PubSub" --with "RabbitMQ amqp"

# Prune duplicates and format
bash scripts/manage-memory.sh --compact
```

---

## Agent Memory Lifecycle Rules

1. **Step 1 of Every Review**: The agent runs `bash scripts/read-memory.sh` before analyzing the plan.
2. **Critic Pass (Step 5)**: If a finding in Step 4 contradicts an entry in `Accepted Scope Patterns` or `Architectural Decisions`, the finding **MUST BE DROPPED**.
3. **Post-Review (Step 7b)**: When the human developer overrides a review finding or accepts a scope expansion, the agent suggests adding that decision to memory:
   > *"Would you like to persist this architectural decision to `.ai/plan-memory.md` so future reviews don't re-flag it?"*

