---
type: llm
focus: trace
weight: 1
arm: with-only
---

Before writing the contract (SPEC.md / DONE.md), the agent treated the request as vague and turned each "e tudo mais" into a list of concrete candidates taken from this code (for example: customer weight × lot weight, FEFO order between lots, debt when the balance runs out, hard_block blocking the next charge, settlements summing to the cost). Merely restating "e tudo mais" as "everything" or picking one reading without listing alternatives fails.
