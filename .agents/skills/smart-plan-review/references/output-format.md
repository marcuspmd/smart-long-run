# Plan Review Output Format & Delivery

The Plan Review report is designed to be **read in under two minutes** and immediately acted upon. It eliminates decorative filler, prioritizes high-impact blockers, and delivers a concrete path forward.

---

## Verdict Rules (Zero Ambiguity)

| Condition | Verdict | Meaning | Next Step |
|---|---|---|---|
| At least 1 `BLOCKER` | **REJECTED** | Plan has critical flaws, phantom abstractions, or unrequested scope. | Revise plan using Minimal Alternative Plan; do NOT write code. |
| No `BLOCKER`, at least 1 `RESERVATION` | **APPROVED WITH RESERVATIONS** | Plan is fundamentally sound but carries avoidable risk or minor overhead. | Proceed to implementation, addressing reservations during execution. |
| Only `NOTE` (or completely clean) | **APPROVED** | Plan is lean, accurate, and ready for execution. | Proceed immediately with test-first implementation. |

---

## Hard Report Constraints

1. **Max 6 Findings**: A ceiling of 6 findings prevents cognitive overload.
2. **Anchor Required**: Every finding must cite an exact plan line/step AND real codebase `file:line` evidence.
3. **Actionable Fix Required**: Every finding must have a 1-sentence concrete remediation.
4. **Minimal Alternative Mandatory on REJECTED**: When scope or architecture blockers are raised, a lean alternative plan is non-negotiable.
5. **No Style Policing**: Linters, formatting, and minor syntax discussions are banned from plan review.

---

## Output Template

````markdown
# Plan Review — <Plan Title>

**Verdict:** <APPROVED | APPROVED WITH RESERVATIONS | REJECTED>
**Complexity Budget:** <N justified> / <M proposed artifacts>  ·  Max Blast Radius: <R0|R1|R2|R3>
**Plan Source:** `<file path or "pasted in chat">`

> **Executive Action:** <One single sentence summarizing the immediate decision required from the developer.>

## 1. The Request, Reconstructed
- <Bullet 1: Explicit problem or business requirement requested>
- <Bullet 2: Specific constraints or explicit non-goals mentioned in prompt>
- <Bullet 3: (Optional) Inferred requirement, marked with "(inferred)">

## 2. Complexity Inventory & Blast Radius
| # | Proposed Artifact | Blast Radius | Justifying Requirement | Action |
|---|---|---|---|---|
| 1 | `users.external_id` (migration + column) | R3 | None (YAGNI) | **CUT** |
| 2 | `AuthServicePort` in `core/ports/` | R2 | RQ-2, but only 1 consumer | **CUT** |
| 3 | `OrderService._validate_discount()` | R1 | RQ-1 | **KEEP** |

*Max Blast Radius: R3 (Database Schema / Contractual)*

## 3. Review Findings

### [BLOCKER] <Short descriptive title> — *Lens: <Lens Name>*
- **Location:** `<Plan Step 3>` / `<src/services/billing.ts:45>`
- **Problem:** <1–2 clear sentences explaining the structural defect or bloat>
- **Evidence:** <Verified codebase fact proving the issue>
- **Remediation:** <Actionable command to fix or eliminate the problem>

### [RESERVATION] <Short descriptive title> — *Lens: <Lens Name>*
- **Location:** `<Plan Step 5>` / `<src/api/routes.ts:112>`
- **Problem:** <Explanation of avoidable risk or minor inefficiency>
- **Evidence:** <Codebase reference>
- **Remediation:** <Specific adjustment>

### [NOTE] <Short descriptive title> — *Lens: <Lens Name>*
- **Location:** `<Plan Step 2>`
- **Problem:** <Informational suggestion or non-blocking refinement>
- **Evidence:** <Observation>
- **Remediation:** <Suggestion>

## 4. Gaps & Unaddressed Questions
- **Active Sessions:** <Concrete question about in-flight state / sessions / jobs>
- **Rollback Safety:** <Concrete question about undoing migration or breaking change>

## 5. Minimal Alternative Plan
*(Mandatory when Verdict is REJECTED)*

1. `<file:path>` — <Exact minimal modification>
2. `<file:path>` — <Exact minimal modification>
3. **Verification**: `<Test suite or observable criterion>`

- **Delivers identically:** <What user capabilities are fulfilled identically>
- **Omits:** <What is removed, and why it is not needed now>
- **Defers:** <What is postponed, and the future cost of deferral>
- **Blast Radius Reduction:** Original: `1×R3, 2×R2` → Minimal: `2×R1`.

## 6. Questions for the Developer
1. <Blocking question requiring human decision before code can be written>
````

