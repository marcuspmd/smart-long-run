---
name: smart-plan-review
description: Context-aware implementation plan review with persistent memory, automated codebase evidence verification, blast radius analysis, and specialist lenses (Product, Architecture, YAGNI, Risk & Ops, QA). Reviews, critiques, and stress-tests implementation plans BEFORE any code or test is written. Prevents scope bloat, phantom abstractions, and architectural debt. Trigger with "review this plan", "review my plan", "critique this plan", "stress test this plan", "check plan before coding", "review the plan", "review implementation plan", "verify this spec", "is this plan overengineered".
allowed-tools: "Read,Glob,Grep,Bash(bash:*),Bash(git:*),Bash(rg:*),Bash(stat:*),Bash(find:*),Bash(wc:*),mcp__*,mcp_*"
version: "1.0.0"
---

# Smart Plan Review

Context-aware AI implementation plan review with persistent project memory, codebase evidence verification, blast radius scoring, and specialist lenses.

## Overview

This skill acts as the mandatory quality gate between **planning** and **implementation**. It executes once an implementation plan exists, **before any code or tests are written**.

The most expensive mistake in a software project is rarely a syntax bug or unit failure — it is **a plan whose scope outgrows the underlying problem**. A plan introducing unneeded database tables, redundant abstraction layers, or speculative configuration flags imposes an ongoing cognitive and maintenance tax on every future developer and AI session.

Catching architectural divergence, phantom abstractions, and scope bloat at the plan stage is **10× to 100× cheaper** than refactoring merged code or reverting production database migrations.

Responds in the user's language unless repository conventions require otherwise.

> **Path Note**: `{baseDir}` represents the installation path of this skill. If invoking from within the skill directory, relative paths (`./scripts/...` and `./references/...`) can be used directly.

---

## How to Invoke

**Natural language** — activates automatically from these phrases:

| What the user says | Review action taken |
|---|---|
| "review this plan" / "review my plan" | Auto-detects newest plan or inspects pasted plan |
| "stress test this plan" / "critique this plan" | Rigorous adversarial review across all 6 lenses |
| "check plan before coding" / "review before implementation" | Pre-flight validation gate before code phase |
| "is this plan overengineered?" | YAGNI & Complexity Budget deep dive |
| "/smart-plan-review init" / "init plan review" | Intelligent agent-guided project setup (surveys repo, asks calibration questions, writes tailored configs) |
| "install plan hooks" / "setup git plan hook" | Installs git pre-commit plan validation (`install-hooks.sh`) |
| "save architectural decision to plan memory" | Add decision to memory (`manage-memory.sh --add`) |
| "forget rule about X in plan memory" | Memory removal (`manage-memory.sh --remove`) |
| "compact plan memory" / "clean up plan memory" | Memory deduplication & pruning (`manage-memory.sh --compact`) |

**Slash commands**: `/smart-plan-review` (or `/plan-review`), `/smart-plan-review init`

---

## Prerequisites & Optional Files

- **Optional configuration files**:
  - `~/.ai/plan-review.yml` — global defaults
  - `.ai/plan-review.yml` or `.ai/plan.yml` (or `.ai/review.yml`) — project plan review configuration
  - `.ai/plan-memory.md` — persistent memory of approved decisions, conventions, and accepted scope patterns
  - `.ai/plan-rules.md` — team-specific architectural constraints in Markdown
  - `docs/architecture.md`, `docs/adr/*.md`, or `CONTRIBUTING.md` — repository architecture and design guidelines

See `{baseDir}/references/config-guide.md` and `{baseDir}/references/memory-guide.md` for full references.

---

## Instructions

### Step 0: Locate the Plan and the Original Request

1. **Locate the plan**: Run the plan detector to locate the latest plan file, search plans, or inspect metadata:

```bash
# Auto-detect most recently modified plan in standard directories
bash {baseDir}/scripts/detect-plan.sh

# Or inspect a specific plan path:
# bash {baseDir}/scripts/detect-plan.sh --plan path/to/plan.md

# Or list all available plans in the project:
# bash {baseDir}/scripts/detect-plan.sh --list
```

The plan may arrive in various formats:
- **Planner / Plan mode file**: `.claude/plans/*.md`, `plans/*.md`, `docs/plans/*.md`, or `~/.claude/plans/*.md`.
- **Pasted into chat**: Use the provided text directly.
- **Formal specification / RFC**: `docs/specs/*.md`, `specs/*.md`, or RFC documents.
- **Described conversationally**: Reconstruct the plan as concise bullet points and confirm with the user before proceeding.

2. **Retrieve the Original Request**:
Identify the original user prompt or issue description where the requirement was defined. If missing, ask in a single direct sentence:
*"What was the original problem or requirement that triggered this plan?"*

3. **Run Pre-Review Hook** (if configured):
```bash
bash {baseDir}/scripts/run-hook.sh pre_review --plan "<target_plan_path>"
```

---

### Step 1: Load Project Context & Memory

1. Load configuration:
```bash
bash {baseDir}/scripts/load-config.sh
# Or pass custom paths:
# bash {baseDir}/scripts/load-config.sh --global ~/.ai/plan-review.yml --config .ai/plan-review.yml
```

2. Load persistent plan memory:
```bash
bash {baseDir}/scripts/read-memory.sh
```

3. Read `.ai/plan-rules.md` or `.ai/review-rules.md` if present in the repository root.
4. Read recent Architecture Decision Records (`docs/adr/`) or `docs/architecture.md` if present.
5. Discover peer skills to extract relevant domain checklists:
```bash
bash {baseDir}/scripts/discover-skills.sh
```
Read the SKILL.md of discovered skills to extract domain constraints (database, auth, API standards) to enrich Step 4 passes. Do not invoke the skills.

---

### Step 2: Codebase Grounding & Evidence Verification

> **CRITICAL RULE**: No review lens may render judgment without verified codebase facts.
> All critiques must stem from real codebase files, not from what the plan claims.

Run the automated evidence auditor against the plan:
```bash
bash {baseDir}/scripts/verify-plan-evidence.sh --plan <path-to-plan>
# Or pipe pasted plan content:
# echo "<plan content>" | bash {baseDir}/scripts/verify-plan-evidence.sh
```

Verify each factual claim in the plan:
- **"X does not exist today"**: Run search (`rg` or `grep`) to verify. Most scope inflation stems from assuming something doesn't exist when it already does.
- **"Field or table Y needs to be created"**: Inspect current schemas and migration histories (`migrations/`, `prisma/`, `db/`).
- **"Data is not available at layer Z"**: Trace call chains and context parameters; check if an existing session or request token already holds it.
- **"Touched files"**: Verify all files the plan intends to modify. If a cited file does not exist or serves a completely different role, flag it immediately.

Record each verified check with `file:line`. **Every finding must cite exact file and line numbers.**

---

### Step 3: Traceability (Request vs. Plan) & Blast Radius

Compile two lists and cross-reference them:
1. **Explicit Requirements**: What was explicitly requested (including explicit non-goals).
2. **Proposed Artifacts**: Every table, migration, interface, class, endpoint, config flag, or public signature change.

For each artifact, ask:
> **"Which explicit requirement fails to be met if this artifact is deleted?"**

If no requirement fails, the artifact is **unrequested scope**.

#### Blast Radius Inventory (R0 – R3)

Classify each artifact into its maintenance blast radius:
- **R0 (Localized)**: Single function body or private helper in 1 file.
- **R1 (Module-Internal)**: Internal to a single feature module or service.
- **R2 (Shared Contracts & Core)**: Shared interfaces, core domain entities, DI container, global state. *Requires strong justification.*
- **R3 (Database & Contracts)**: DB schema, persistent migrations, external API contracts. *Demands rollback strategy & zero-downtime expand/contract.*

Calculate the opening metric: `<justified artifacts> / <total proposed artifacts>` and Max Blast Radius.

---

### Step 4: The Specialist Lenses

Evaluate the plan through each relevant lens in sequence:

1. **Product Owner Lens** — Solving the right problem? Scope fidelity, explicit non-goals, incremental delivery.
   *(See `{baseDir}/references/lens-product.md`)*
2. **Product Critic Lens** — The Devil's advocate: unstated assumptions, treating symptoms vs root cause, discarded simple paths.
   *(See `{baseDir}/references/lens-product.md`)*
3. **System Architect & Design Patterns Lens** — Dependency rules, layer boundaries, abstraction tax, single-consumer interfaces, R2/R3 justification, AND **Design Pattern fit** (Creational: Factory/Builder; Structural: Adapter/Facade; Behavioral: Strategy/State/Command vs huge `if/else` ladders).
   *(See `{baseDir}/references/lens-architecture.md` and `{baseDir}/references/lens-design-patterns.md`)*
4. **Minimalist / YAGNI Lens** — Radical simplification, artifact-by-artifact elimination, point of divergence, anti-patternitis guard.
   *(See `{baseDir}/references/lens-yagni.md`)*
5. **Frontend, Component Reusability & A11y Lens** *(Run when touching UI/client code)* — Reusability of existing design system primitives (`components/ui`), WCAG 2.1 AA keyboard/focus/ARIA accessibility, URL vs local vs global state placement, and CLS/LCP performance.
   *(See `{baseDir}/references/lens-frontend.md`)*
6. **Risk & Operations Lens** — Zero-downtime DB migrations, locks, active sessions, cache TTL/invalidation, PII, failure visibility.
   *(See `{baseDir}/references/lens-data-ops.md`)*
7. **QA & Testing Lens** — Testability before code, observable behavior, in-memory fakes vs live network, edge cases.
   *(See `{baseDir}/references/lens-qa.md`)*

See `{baseDir}/references/lenses.md` for consolidated triggers.

---

### Step 5: Reflection / Critic Pass (Anti-Hallucination Filter)

Before generating the report, challenge every collected finding:

1. **Grounded in code?** Is the finding backed by verified `file:line` proof, or is it an assumption? Drop ungrounded findings.
2. **In memory?** Does `.ai/plan-memory.md` list this as an accepted pattern or established ADR? If yes, **DROP IT**.
3. **Actionable fix?** Does the finding provide a concrete 1-sentence remediation? If you cannot state the fix clearly, reframe as an open question.
4. **Hard Ceiling**: **Maximum 6 findings across the entire report.** Prioritize blockers and high-impact risks; drop trivial stylistic commentary.
5. **Redesign Threshold**: If more than 3 `BLOCKER` items exist, stop enumerating. Conclude: *"This plan requires fundamental redesign."* State the 3 structural flaws and request revision.

Severity scale:
- `BLOCKER` — Halts implementation. Unrequested scope, invalid premise, breaking migration, or severe architectural violation.
- `RESERVATION` — Avoidable risk or minor bloat. Implementation may proceed if addressed during execution.
- `NOTE` — Non-blocking optimization or informational remark.

---

### Step 6: Minimal Alternative Plan (Mandatory on Scope Blockers)

When the Minimalist or Architect lens issues a scope `BLOCKER`, **provide a concrete lean alternative plan**:
- Reference real, existing repository files (`file:line`).
- State what it **delivers identically**.
- State what it **omits** (and why omission is safe now).
- State what it **defers** (along with the trade-off of deferring).
- Quantify blast radius reduction (e.g. `1×R3, 2×R2` → `2×R1`).

---

### Step 7: Format and Deliver Report

Generate the review report using the template in `{baseDir}/references/output-format.md`:

Mechanical verdict rule:
- Any `BLOCKER` → **REJECTED**
- Only `RESERVATION` → **APPROVED WITH RESERVATIONS**
- Only `NOTE` (or clean) → **APPROVED**

1. Output the report directly in the chat.
2. If reviewing a plan file, save the report to `<plan-name>-review.md` in the plan's directory.
3. **Stop and wait**: The developer holds authority to accept or adjust scope. Do not write code or tests until the developer directs next steps.

---

### Step 7b: Post-Review Actions & Memory Lifecycle

If the developer approves an exception or establishes a new project convention:
```bash
# Add accepted decision to persistent memory
bash {baseDir}/scripts/manage-memory.sh --add \
  --section "Architectural Decisions" \
  --entry "ADR-XXX: <Description of accepted design decision>"
```

If post-review MCPs are configured in `.ai/plan-review.yml` (e.g. creating tickets for approved plans or blockers):
- Prompt the user before executing ticket creation.

---

### Step 7c: Execute Post-Review Hooks

Run configured lifecycle hooks based on final verdict:
```bash
# Post-review hook (runs for all completed reviews)
bash {baseDir}/scripts/run-hook.sh post_review --verdict "<VERDICT>" --plan "<plan_path>" --report "<report_path>"

# Verdict-specific hooks
if [ "<VERDICT>" = "REJECTED" ]; then
  bash {baseDir}/scripts/run-hook.sh on_rejected --verdict REJECTED --plan "<plan_path>" --report "<report_path>"
else
  bash {baseDir}/scripts/run-hook.sh on_approved --verdict "<VERDICT>" --plan "<plan_path>" --report "<report_path>"
fi
```

---

## Setup & Initialization Mode (`/smart-plan-review init`)

When triggered via `/smart-plan-review init` or conversational requests like *"init plan review"*, *"configure plan review"*, the agent executes the **Intelligent Initialization Protocol** (detailed in `{baseDir}/references/init-workflow.md`):

1. **Step 1: Codebase Survey**: Inspect the repository root (`package.json`, `composer.json`, `Cargo.toml`, `pyproject.toml`, `migrations/`, `docs/architecture.md`) to detect language, framework, ORM, and architectural patterns.
2. **Step 2: Contextual Interview**: Present the detected stack and ask up to 3 targeted calibration questions in chat (Report Language, Strictness level, and R3 database approval gate).
3. **Step 3: Generate Intelligent Files**:
   - Write `.ai/plan-review.yml` configured to the project.
   - Write `.ai/plan-rules.md` with stack-specific architectural rules (not generic placeholders).
   - Write `.ai/plan-memory.md` seeded with detected conventions and ADRs.
4. **Step 4: Install Git Hooks**: Offer to run `bash {baseDir}/scripts/install-hooks.sh` to prevent committing unreviewed plans.

*(For automated / headless environments, `bash {baseDir}/scripts/init.sh --defaults` can be invoked directly).*

---

## Common Pitfalls to Avoid

- **Accepting claims without codebase verification**: Always check if files, methods, or columns exist.
- **Review noise & nitpicking**: Never exceed 6 findings. Style, naming conventions, and formatting belong to linters and code review.
- **Assuming fewer lines is always simpler**: Deliberate architectural boundaries (such as isolating an external payment engine) protect the system; do not strip necessary safety in the name of false simplicity.
- **Reviewing your own plan without shifting mindset**: If you authored the plan in the current session, state this explicitly in the report and apply stricter skepticism to counteract bias.
