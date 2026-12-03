# Plan Review System Architecture

`smart-plan-review` operates as the mandatory quality gate between the **Planning Phase** and the **Implementation Phase** of software engineering workflows.

Catching architectural divergence, phantom abstractions, and scope bloat at the plan stage is **10× to 100× cheaper** than refactoring merged code or reverting database migrations in production.

---

## The Plan Review Lifecycle

```mermaid
flowchart TD
    A["User Prompt / Feature Request"] --> B["Planner / Plan Mode Drafts Plan"]
    B --> C["smart-plan-review Triggered"]
    
    subgraph ReviewLifecycle ["Plan Review Lifecycle"]
        C --> D["Step 0: Locate Plan & Request (detect-plan.sh)"]
        D --> E["Step 1: Load Config & Memory (load-config.sh, read-memory.sh)"]
        E --> F["Step 2: Codebase Grounding & Evidence (verify-plan-evidence.sh)"]
        F --> G["Step 3: Traceability & Complexity Budget (R0-R3)"]
        G --> H["Step 4: The 6 Specialist Lenses"]
        H --> I["Step 5: Reflection & Critic Pass (Anti-Hallucination Filter)"]
        I --> J["Step 6: Minimal Alternative Plan (if Blockers found)"]
        J --> K["Step 7: Format & Deliver Report (output-format.md)"]
    end

    K --> L{"Verdict?"}
    L -- "REJECTED" --> M["Developer Direction / Revise Plan"]
    L -- "APPROVED / RESERVATIONS" --> N["Proceed to Implementation & Test-First Coding"]
    M --> B
```

---

## Integration with Agent Workflows & Slash Commands

### 1. Plan Mode & Autonomous Agents
When an agent creates an implementation plan in plan mode (e.g. `~/.claude/plans/*.md` or `docs/plans/*.md`), invoke `smart-plan-review` before transitioning to write mode.
The skill will automatically run `scripts/detect-plan.sh`, verify assertions against the codebase with `scripts/verify-plan-evidence.sh`, and output an objective scorecard.

### 2. Natural Language Triggers
The skill activates seamlessly on user requests:
- *"Review this plan"*
- *"Stress-test my implementation plan"*
- *"Critique this spec before we write code"*
- *"Check if this plan is over-engineered"*
- *"Verify this plan against our codebase"*

### 3. Slash Command
Explicitly invoke using:
```
/smart-plan-review
```
or legacy alias:
```
/plan-review
```

---

## Grounding & The Codebase Reality Principle

The fundamental rule of `smart-plan-review` is:
> **No review lens may render judgment without verified codebase evidence.**

Every finding in the review report must cite:
1. **Plan Location**: Step, section, or quoted text from the plan.
2. **Codebase Evidence**: Exact `file:line` reference or confirmed missing file/symbol from the repository.
3. **Actionable Remediation**: A concrete imperative instruction on what to remove, modify, or retain.

Unverified opinions or speculative advice are stripped during the Reflection Pass (Step 5).

