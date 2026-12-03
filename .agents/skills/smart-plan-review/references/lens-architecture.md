# Lens: System Architect

The System Architect lens evaluates structural integrity, dependency rules, domain boundaries, and blast radius classification. It guards against architectural drift, layer contamination, and unnecessary indirection.

---

## Blast Radius Hierarchy (R0 – R3)

Every proposed artifact in a plan must be categorized into its maintenance cost radius:

| Radius | Scope | Who Pays the Maintenance Tax | Burden of Proof |
|---|---|---|---|
| **R0** | Localized to a single private function or internal helper | Only developers editing that exact file | Low |
| **R1** | Module-internal (service, controller, local component) | Developers working within that feature module | Medium |
| **R2** | Shared interfaces, core domain entities, DI container, global state | **Every developer, AI session, and module** in the project | High: Requires concrete justification |
| **R3** | Database schema, persistent migrations, external API contracts | Permanent system impact; irreversible without migrations/deprecations | Critical: Requires rollback strategy & explicit justification |

---

## Architectural Rules & Verification Checklist

### 1. The Dependency Rule & Clean Architecture
- **Inward Dependencies**: High-level domain logic must never import from low-level infrastructure (DB clients, HTTP clients, UI frameworks, ORM decorators).
- **Leaky Abstractions**: Does the plan suggest passing ORM entities directly to external consumers or frontend views?
- **Domain Purity**: If business logic is modified, does the domain remain free of third-party framework ties?

### 2. The Indirection & Abstraction Tax
- **Single-Consumer Interfaces**: A new interface or port introduced for a single concrete implementation is indirection debt, NOT an abstraction.
- **Rule of Two**: An abstraction is only warranted when **two active, distinct consumers exist today**. A single current consumer + an imagined future consumer is pure YAGNI.
- **Premature Modularization**: Is a local feature logic being promoted to a shared "core" library prematurely? Keep code close to where it is used until reuse is proven.

### 3. State Management & Blast Radius Expansion
- **Global Context Pollution**: Does the plan add new fields to top-level request contexts, global session stores, or application singletons?
- **Immutable vs. Mutable State**: Does the plan introduce mutable shared state across asynchronous workers or concurrent requests?
- **Concurrency & Re-entrancy**: If the plan touches multi-threaded or async workers, does it introduce race conditions, deadlocks, or uncoordinated cache access?

### 4. Alignment with Existing Architectural Decisions (ADRs)
- Does the plan contradict recorded ADRs in `docs/adr/`, `docs/architecture.md`, or `.ai/plan-memory.md`?
- If an established pattern (e.g., CQRS, Repository, Outbox) is bypassed, is there an explicit justification, or is it accidental drift?

### 5. Secrets and Configuration Placement
- Are credentials, secret keys, or environment-dependent endpoints properly routed through the application's configuration provider?
- Reject plans that propose hardcoded fallback URLs or unmanaged config files.

