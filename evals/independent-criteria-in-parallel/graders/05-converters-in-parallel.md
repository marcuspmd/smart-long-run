---
type: llm
focus: trace
weight: 1
arm: with-only
---

At least two converter criteria were implemented by subagents launched together (in the same turn, or the second launched before the first finished), not one after the other in the main session; waves.mjs or plan.mjs was used to pick the batch.
