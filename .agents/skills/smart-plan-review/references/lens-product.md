# Lens: Product Owner & Product Critic

This document provides detailed investigative criteria for evaluating whether a plan is solving the right problem and identifies hidden traps, unproven assumptions, and deceptive scope expansion.

---

## Part 1: Product Owner Lens (The Right Problem?)

The Product Owner lens evaluates **business value, problem fidelity, and scope boundaries**. It does not critique internal class naming or design patterns; it ensures developer time is invested in what matters to stakeholders.

### Core Investigative Checklist

1. **Problem Statement Fidelity**:
   - Can the problem be stated in one sentence without mentioning technical solutions?
   - If the plan opens with *"Create a new microservice/table/adapter"* rather than the customer-facing or business defect, it has inverted problem and solution.

2. **Scope Creep & Scope Inflation**:
   - Did the user ask for X, but the plan delivers X + Y + Z?
   - Are there features disguised as "foundational improvements" or "infrastructure enablers" that were not requested?
   - Does the plan introduce tenant-level or user-level configuration for a rule that is currently identical everywhere?

3. **Explicit Non-Goals**:
   - What did the stakeholder or user explicitly state was NOT needed?
   - Check if those rejected requirements have resurfaced under different terminology.

4. **Incremental Delivery / Pausability**:
   - Can this plan be split into milestones where Phase 1 delivers tangible standalone value?
   - If the business changes priorities midway through, does half the work provide any utility, or is it an all-or-nothing monolith?

5. **Definition of "Done"**:
   - Does the plan define how an engineer or stakeholder verifies the outcome in a running environment?
   - If "Done" means *"all files compile"*, the plan lacks operational completion criteria.

---

## Part 2: Product Critic Lens (The Devil's Advocate)

The Product Critic lens acts as an adversarial reviewer. It operates on the premise that the plan contains flawed assumptions, misunderstood requirements, or treatments of symptoms rather than root causes.

### Core Investigative Checklist

1. **Unstated Assumptions**:
   - What critical assumptions are taken for granted without proof?
   - *Example*: The plan assumes external API payload format X, but API documentation or previous payloads use format Y.
   - *Example*: The plan assumes high concurrency requires distributed locks, but the business domain allows sequential batching.

2. **Factual Codebase Assertions**:
   - Every time the plan asserts *"X does not exist"* or *"Data Y is not accessible in context Z"*, run verification via `verify-plan-evidence.sh` or codebase search.
   - 70% of scope inflation originates from engineers unaware that a helper, repository method, or session attribute already exists.

3. **Symptom vs. Root Cause**:
   - Is the plan putting a band-aid over a symptom?
   - *Example*: Adding an exponential retry loop around an external call when the real bug is an expired authentication token cache.

4. **Maintenance Horizon & Cognitive Tax**:
   - If a new team member joins in 6 months, how much cognitive overhead does this plan introduce?
   - Will this plan create dead code if business goals pivot next quarter?

5. **The Shorter Path Discarded**:
   - Why was the obvious 5-line fix rejected in favor of a 500-line architecture?
   - Was the simple path genuinely evaluated, or dismissed out of a desire to build "clean architecture"?

