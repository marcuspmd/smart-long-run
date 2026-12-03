# Review Report Format

Use this template. It is deliberately compact: the report is designed to be read completely in two minutes and acted upon immediately.

Omit empty sections — do not write "No findings" repeatedly. If no gaps exist, omit the "Gaps" section entirely.

---

## Template

````markdown
# Plan Review — <Plan Title>

**Verdict:** <APPROVED | APPROVED WITH RESERVATIONS | REJECTED>
**Complexity Budget:** <N justified> / <M proposed artifacts>  ·  Max Blast Radius: <R0|R1|R2|R3>
**Plan Source:** `<file path or "pasted in chat">`

> <One sentence stating the required immediate action. E.g.: "Trim the 3 R2 artifacts identified in section 2 and the plan is approved." or "Ready for implementation.">

## 1. The Request, Reconstructed

<2–4 bullet points detailing what was actually requested, including explicit non-goals. Mark inferred items with "(inferred)".>

## 2. Complexity Inventory

| # | Proposed / Modified Artifact | Blast Radius | Justifying Requirement | Verdict |
|---|---|---|---|---|
| 1 | `users.external_id` (column + migration) | R3 | — | **CUT** |
| 2 | `AuthServicePort` in `core/ports/` | R2 | RQ-2, but only 1 consumer | **CUT** |
| 3 | `OrderService._validate_discount()` | R1 | RQ-1 | Keep |

<If the plan proposes 3 artifacts or fewer and all are justified, replace the table with a concise summary sentence.>

## 3. Findings

Ordered by severity. Standard format:

**[BLOCKER] <Short descriptive title>** — *Lens: <Lens Name>*
- **Location:** `<Plan, Step 4>` / `<src/services/billing.py:42>`
- **Problem:** <What is incorrect or excessive, in 1–2 clear sentences>
- **Evidence:** <Verified codebase fact supporting the finding>
- **Remediation:** <Actionable instruction on how to resolve it>

**[RESERVATION] ...**

**[NOTE] ...**

## 4. Gaps — Unaddressed Questions

<Concrete operational questions that implementation will encounter and the plan currently omits. One line each. Include only questions with direct architectural or failure-mode consequences.>

- Active user sessions: Is the new state attribute optional, or does resuming an existing session cause deserialization errors?
- Database backfill: Will existing records be updated in the migration script, or remain NULL indefinitely?

## 5. Minimal Alternative Plan

<Mandatory when a scope BLOCKER is issued. Concrete implementation steps with real file paths.>

1. `<file>` — <specific change>
2. `<file>` — <specific change>
3. Testing: <what observable behaviors to assert>

**Delivers identically:** <Features delivered identically to original plan>
**Omits:** <What is omitted, and why omission is acceptable now>
**Defers:** <What is postponed, and the cost/trade-off of deferral>

**Blast Radius Comparison:** Original: `<n>×R2, <n>×R3` → Minimal: `<n>×R1`.

## 6. Questions for the Developer

<Strictly blocking questions requiring developer decisions before implementation proceeds. Cite relevant project ADRs or open architectural decisions if applicable.>

1. ...
````

---

## Writing Guidelines

- **Concise, direct English**, with no hedging. Prefer "This introduces unneeded complexity" over "This could potentially add slight overhead."
- **No decorative praise.** If the plan is well-designed, the verdict conveys that. A single sentence noting what was handled well is sufficient; lengthy praise is filler.
- **Never fabricate `file:line` references.** If not verified against the actual files, state "Unverified" and frame the point as an open question rather than a definitive finding.
- **`APPROVED` reports are brief.** Verdict, reconstructed request, a short sentence explaining why scope is well-calibrated, and minor notes if any. Three paragraphs are enough — bloating the review of a good plan is the same mistake as bloating the plan itself.
- **Calibrate length to the decision.** The report exists so the developer can decide "proceed or revise" in two minutes. A healthy plan fits on half a page; a fundamentally flawed plan fits on one page (with the direct instruction to redesign). Detailed multi-point reviews are only needed when a generally sound plan has specific independent points to fix — and even then, the 6-finding cap applies.
- **Keep each finding compact.** Location / Problem / Evidence / Remediation in one or two sentences each.

---

## Calibrating Example — The Unnecessary Generic Subsystem

A reference example demonstrating what this review should catch *before* implementation begins:

> **Verdict:** REJECTED
> **Complexity Budget:** 2/8 justified  ·  Max Blast Radius: R2
>
> **[BLOCKER] Generic external JWT auth service for a single consumer** — *Lens: Minimalist*
> - **Location:** Plan, steps 3–7 (`ExternalJwtAuthService`, `external_token_validator`)
> - **Problem:** The plan constructs a full generic external JWT authentication workflow to serve a single client integration.
> - **Evidence:** `SessionContext.access_token`, which `ClientAuthService` already receives upon completing initial authentication, is already the signed JWT issued by the external provider. The data that the proposed subsystem was designed to fetch is already present at the end of the existing flow.
> - **Remediation:** Decode the existing token directly within `ClientAuthService._complete()` and extract the tenant identifier. Eliminate `ExternalJwtAuthService` and `external_token_validator`.

Notice why this finding succeeded: it was not a generic complaint that the plan felt "too big" — it was a **verified factual check against the codebase** proving that the necessary data was already available. That is the exact check this review must execute consistently.

