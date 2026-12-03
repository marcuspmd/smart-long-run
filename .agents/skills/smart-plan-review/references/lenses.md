# The Six Lenses

Each lens represents a distinct perspective on the same plan. Evaluate the plan through each lens once, in sequence. The questions below are investigative triggers designed to expose flaws, not a checklist to recite verbatim in the report. Most questions will yield no findings, which is expected.

Universal rule: **Every finding requires an anchor** (`file:line` in the codebase or an exact step/quote from the plan) **and an actionable remediation**.

> For deep-dive guides per lens, see:
> - [`references/lens-product.md`](lens-product.md) — Product Owner & Product Critic
> - [`references/lens-architecture.md`](lens-architecture.md) — System Architect & Blast Radius (R0–R3)
> - [`references/lens-design-patterns.md`](lens-design-patterns.md) — Design Patterns (Creational, Structural, Behavioral)
> - [`references/lens-frontend.md`](lens-frontend.md) — Frontend Architecture, Component Reusability & A11y (WCAG 2.1 AA)
> - [`references/lens-yagni.md`](lens-yagni.md) — Minimalist / YAGNI & Scope Deflation
> - [`references/lens-data-ops.md`](lens-data-ops.md) — Risk & Operations, Migrations, Rollback
> - [`references/lens-qa.md`](lens-qa.md) — QA & Testability Strategy

---

## 1. Product Owner — The Right Problem?

Evaluates business value and requirements, not internal code design.

- What is the user or business problem in one sentence? If the plan does not state this explicitly, it started from the solution rather than the problem.
- Does the plan address **the reported issue**, or a generalized version that was never requested?
- What did the user/stakeholder explicitly say they **did not** want? Has that resurfaced under a different name?
- Is any portion of the plan justified solely by an unverified hypothetical future need? Name it.
- Is the definition of "Done" explicit? How will the developer verify that the feature works in a running environment?
- Is there a partial delivery path — a milestone that delivers standalone value and allows pausing if priorities change?

Typical finding: *The plan introduces tenant-level configuration for a rule that is currently identical across all tenants, despite no requirement requesting per-tenant variation.*

---

## 2. Product Critic — The Devil's Advocate

Challenges the plan under the assumption that it contains critical oversights.

- What are the **unstated assumptions**? List them. Which one, if false, invalidates the entire plan?
- What factual assertion about the codebase does the plan make without proof? (Inspect and verify — see Step 1 in the skill).
- Is there a shorter path that the plan overlooked or discarded? Why was it rejected — or was it never considered?
- If business requirements shift in two weeks, how much of this work becomes dead code or throwaway complexity?
- Does the plan address the root cause or merely treat a symptom? If it only addresses a symptom, where will the root cause resurface?
- If another developer or AI agent reads this plan in three months without prior context, what will they misinterpret?

Typical finding: *The plan assumes user profile data is unavailable to the downstream service, but it is already passed in the authenticated session context — the core premise justifying steps 3 through 6 is false.*

---

## 3. System Architect — Project & Architecture Compliance

Evaluates structural integrity against project standards, architectural patterns, and design principles.

- **Dependency Rule:** Does the plan leak third-party frameworks, database drivers, or external transport details into core domain or business logic layers?
- **New Interfaces / Abstractions:** Does the plan introduce a new interface, port, or abstract layer? Is there a **concrete, immediate need for swappability or isolation**, or is it an unnecessary level of indirection?
- **Component Scope & Boundaries:** Is feature-specific logic being placed in shared/global packages or core domain entities instead of staying encapsulated within its local feature module?
- **Shared State / Context:** Does new state belong in a local context, or is it polluting global state / top-level context objects? (Global state additions represent an R2 blast radius and demand strong justification).
- **Separation of Concerns:** Are orchestration, business validation, and I/O mechanisms cleanly separated? Does the plan avoid conflating business rules with presentation or transport logic?
- **Established Architectural Decisions & Design Patterns:** Does the plan conform to existing codebase patterns (Factories, Adapters, Builders, Strategies)? Does the plan propose a 100-line `if/else` ladder where a **Strategy** or **State** pattern is the canonical solution? Does it construct complex aggregates without a **Builder**? Does it call external vendor APIs without an **Adapter**? *(See `references/lens-design-patterns.md`)*
- **Configuration & Secrets:** Are configurations, API keys, and credentials handled through standard environment/configuration providers rather than hardcoded or stored inappropriately?
- **Naming Conventions & Consistency:** Do new identifiers, files, and classes adhere to the project's language and naming conventions?

Typical finding: *The plan introduces a generic `NotificationServicePort` in the shared core library when only a single local billing module consumes it — it should reside locally within the billing module.*

---

## 4. Minimalist / YAGNI — The Smallest Change That Works

The primary defense against over-engineering. The goal of this lens is to **attempt to dismantle the plan through radical simplification** and honestly report the results.

Methodology (in order):

1. **Pinpoint the actual divergence point.** What is the single line, function, or handler where current behavior differs from desired behavior? Start there and expand outward only as far as necessary to satisfy the test.
2. **Eliminate artifacts one by one.** For each new field, table, interface, flag, or rule: mentally delete it and identify which requirement breaks. If no requirement breaks, eliminate it from the minimal plan.
3. **Question the necessity of new persistent data.** New database columns are R3. Does the data already exist in a related entity, request token, external API response, or can it be computed on the fly?
4. **Question configurable toggles.** Every configuration flag doubles the state space for testing and future maintenance. A setting should only be configurable when multiple distinct values exist in reality today, not when they are merely conceivable.
5. **Count the consumers of new abstractions.** One consumer = indirection, not an abstraction. Two real, present use cases = possible justification. One use case and a hypothetical = YAGNI.
6. **Detect duplication.** Many inflated plans unwittingly reimplement capabilities that already exist under a different name in the codebase.

If, after this analysis, the plan cannot be reduced, **state that clearly** — "Attempted reduction; all proposed artifacts are necessary because of X, Y, and Z." This differentiates disciplined critique from unthinking anti-scope bias.

Typical finding: *The plan creates a new database column, a backfill migration, and an ORM update to persist an external reference ID that is already returned in the third-party API payload on every request.*

---

## 5. Risk & Operations — Post-Merge Realities

Evaluates operational safety, reliability, and lifecycle concerns once the code reaches production.

- **Database Migrations:** Are schema changes backward-compatible? Can old application code run against the new schema during zero-downtime deployments? Does the migration run table locks on large tables? Is there a safe rollback plan?
- **Active Sessions & In-Flight State:** Does altering session schemas, cache structures, or state payloads break currently active user sessions or in-flight background jobs?
- **Multi-Tenancy & Data Isolation:** Is newly introduced data properly scoped to tenant/organization boundaries? Can one tenant access or leak data to another? Are cache keys correctly tenant-isolated?
- **Caching & Invalidation:** Do new cache entries specify a clear Time-To-Live (TTL) and invalidation trigger? Who invalidates the cache when underlying data mutates?
- **Security & Privacy:** Does the plan log, persist, or expose sensitive attributes (passwords, tokens, PII, financial data)? Are sensitive fields encrypted at rest and in transit? Are secrets retrieved from designated secret managers or environment variables?
- **Third-Party Resilience:** If an external API, microservice, or dependent system times out, fails, or changes its response format, what does the user experience? Does the system fail closed and explicitly, or produce inconsistent state?
- **Observability:** When an unexpected error occurs in production, will logs, metrics, or distributed traces provide sufficient diagnostic detail without requiring speculative debugging?
- **Resource & API Costs:** Does the plan introduce unbounded loops, redundant remote calls, heavy database queries, or unmetered external API invocations?

Typical finding: *The plan adds a non-nullable column without a default value to an active high-volume table, which will lock the table and fail any in-flight instances of the previous deployment version.*

---

## 6. QA / Testing Strategy

A quality plan must support a clear, verifiable test strategy before implementation begins.

- Can automated tests be written directly from this plan before writing the implementation code? If expected behaviors are not stated in observable terms, test-first development is blocked.
- Does each new state transition, business rule, or decision branch cover the necessary scenarios: happy path, ambiguous/edge conditions, and invalid inputs?
- Does the plan specify test placement that mirrors the project's testing conventions?
- Test doubles and fakes: Do external boundaries (databases, third-party APIs, message queues) allow straightforward in-memory fakes or mocks, or does the plan require live network connections to execute tests?
- Regression footprint: Which existing test suites or features are likely to be impacted by these changes? Are public contract modifications flagged?
- Are manual testing steps clearly distinguished from automated verification? If a manual verification step is truly unavoidable (e.g., verifying a physical third-party webhook callback), is it explicitly identified rather than glossed over?

Typical finding: *The plan specifies 'improve search ranking accuracy' without any measurable criteria or assertions, making it impossible to write deterministic unit or integration tests prior to implementation.*

---

## 7. Frontend, Reusability & A11y (When Touching Client Code / UI)

Evaluates UI architecture, component duplication, accessibility standards, and state hygiene. *(See `references/lens-frontend.md`)*

- **Component Reusability:** Does the project already have a UI kit or primitives in `components/ui` (Dialog, Button, Select, Dropdown)? Is the plan creating a duplicate component from scratch instead of composing existing primitives?
- **WCAG 2.1 AA Accessibility:**
  - Are actions using semantic `<button>` instead of clickable `<div>`?
  - Do modals/drawers specify focus trapping, `Escape` key listeners, and `aria-modal="true"`?
  - Are form validation errors tied to inputs via `aria-invalid` and `aria-describedby`?
- **State Placement:** Does the plan misuse global state stores (Zustand, Redux) for local transient UI state or URL query parameters (search, pagination, tabs)?
- **Performance & CLS:** Are heavy visual dependencies lazy-loaded? Do dynamic containers have skeleton/aspect-ratio bounds to prevent layout shifts?

Typical finding: *The plan proposes creating a custom `ConfirmDeleteModal.tsx` from scratch with raw HTML/CSS. Evidence: `src/components/ui/alert-dialog.tsx` already exists and provides accessible focus trapping and keyboard shortcuts. Remediation: Compose the existing `AlertDialog` component.*

