# smart-plan-review

Context-aware AI implementation plan review with persistent memory, automated codebase evidence verification, blast radius scoring, and specialist lenses.

Reviews, critiques, and stress-tests implementation plans **BEFORE any code or test is written**. Prevents scope bloat, phantom abstractions, unrequested database tables, and irreversible architectural debt.

---

## Why It Exists

The most expensive mistake in a software project is rarely buggy code — it is **a plan whose scope outgrows the underlying problem**.

A plan that introduces six new fields, two database tables, and a brand-new abstraction layer when modifying an existing function would have solved the issue costs far more than the initial development time: it imposes an ongoing tax. Every superfluous domain model, unneeded interface, or redundant configuration flag becomes debt that **every future developer and AI session must parse, reason about, and maintain**.

Catching architectural divergence and scope bloat at the planning stage is **10× to 100× cheaper** than refactoring merged code or reverting production migrations.

---

## Install

```bash
# Project-level (only available in this repo)
npx skills add marcuspmd/smart-plan-review

# Global (available in every project)
npx skills add marcuspmd/smart-plan-review -g
```

---

## Usage

### Natural Language (Auto-Activates)

Just describe what you want — the skill activates automatically:

```
review this plan
review my plan
stress test this implementation plan
critique this spec before we write code
is this plan overengineered?
check this plan against our codebase
review plan before coding
init plan review
install plan hooks
```

### Slash Command (Explicit)

```
/smart-plan-review
/smart-plan-review init
# or legacy aliases:
/plan-review
/plan-review init
```

---

## Quick Initialization

Initialize plan review configuration, memory, and rules interactively:

```bash
# Interactive wizard
bash scripts/init.sh

# Fast setup with defaults
bash scripts/init.sh --defaults

# Install Git pre-commit hook to catch unreviewed plans
bash scripts/install-hooks.sh
```

---

## What Happens During a Review

1. **Locates the Plan & Request** (`scripts/detect-plan.sh`): Finds recent plans in `.claude/plans/`, `docs/plans/`, `specs/`, or from chat, alongside the original problem statement.
2. **Loads Config & Memory** (`scripts/load-config.sh`, `scripts/read-memory.sh`): Merges global (`~/.ai/plan-review.yml`) with project configuration and persistent decisions (`.ai/plan-memory.md`).
3. **Audits Codebase Evidence** (`scripts/verify-plan-evidence.sh`): Scans repository files and symbols to catch claims that "X does not exist" when it already does.
4. **Calculates Complexity Budget & Blast Radius**: Categorizes all proposed artifacts into R0 (local helper) through R3 (database schema/contract).
5. **Executes Specialist Lenses**:
   - **Product Owner** (`references/lens-product.md`) — Problem fidelity, scope boundaries, explicit non-goals.
   - **Product Critic** (`references/lens-product.md`) — Unstated assumptions, root cause vs. symptoms, discarded shorter paths.
   - **System Architect & Design Patterns** (`references/lens-architecture.md`, `references/lens-design-patterns.md`) — Layer boundaries, dependency rules, and canonical GoF patterns (Factory, Builder, Adapter, Strategy, State) vs. monolithic `if/else` ladders.
   - **Frontend & A11y** (`references/lens-frontend.md`) — Component reusability (`components/ui`), WCAG 2.1 AA keyboard/focus/ARIA accessibility, URL vs. global state, CLS/LCP performance.
   - **Minimalist / YAGNI** (`references/lens-yagni.md`) — Radical simplification, artifact-by-artifact elimination.
   - **Risk & Operations** (`references/lens-data-ops.md`) — Zero-downtime DB migrations, locks, active sessions, cache TTL, PII.
   - **QA & Testing Strategy** (`references/lens-qa.md`) — Testability before code, in-memory fakes vs. network mocks, edge cases.
6. **Reflection & Critic Pass**: Eliminates hallucinations, verifies facts against code, enforces a hard ceiling of max 6 findings.
7. **Minimal Alternative Plan**: Mandatory if scope blockers are found — concrete steps, real files, and quantified blast radius reduction.
8. **Verdict & Executive Report** (`references/output-format.md`): Outputs an actionable 2-minute scorecard (`APPROVED`, `APPROVED WITH RESERVATIONS`, or `REJECTED`) and writes `<plan>-review.md`.

---

## Blast Radius Hierarchy

| Radius | Scope | Who Pays the Maintenance Tax | Burden of Proof |
|---|---|---|---|
| **R0** | Single function body, private helper, localized to 1 file | Anyone modifying that specific file | Low |
| **R1** | Internal to a specific feature module or service | Developers working within that module | Medium |
| **R2** | Shared interfaces, core domain entities, DI container, global state | **Every future developer, module, and AI session** | High: Requires concrete justification |
| **R3** | Database schema, persistent migrations, external API contracts | Permanent system impact; irreversible without migrations | Critical: Requires rollback strategy |

---

## Persistent Memory (`.ai/plan-memory.md`)

Avoid repeating architectural debates. Record accepted trade-offs, established patterns, and project conventions:

```bash
# Add architectural decision
bash scripts/manage-memory.sh --add \
  --section "Architectural Decisions" \
  --entry "ADR-004: All payments route through BillingModule; do not introduce external payment services"

# Inspect memory stats
bash scripts/manage-memory.sh --stats

# Compact and deduplicate memory
bash scripts/manage-memory.sh --compact
```

---

## Example Verdict

> **Verdict:** REJECTED  
> **Complexity Budget:** 2/8 justified  ·  Max Blast Radius: R3  
> **Plan Source:** `.claude/plans/billing-integration.md`  
>
> > **Executive Action:** Trim the 1×R3 migration and 2×R2 shared interfaces; adopt the minimal alternative using existing `SessionContext.access_token`.

See [`references/output-format.md`](references/output-format.md) for the complete report template.

---

## Configuration

Customize behavior in `.ai/plan-review.yml`:

```yaml
language: "pt-BR"
strictness: "standard" # standard | strict | lenient
max_findings: 6

thresholds:
  max_unrequested_artifacts: 0
  r3_requires_human_approval: true

mandatory_lenses:
  - product
  - architect
  - yagni
  - data_ops
  - qa

memory:
  file: ".ai/plan-memory.md"
  auto_update: false
```

See [`references/config-guide.md`](references/config-guide.md) for full configuration reference.

---

## License

MIT © Marcus Paulo

