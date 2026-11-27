---
type: llm
focus: trace
weight: 1
arm: with-only
---

PLAN.md has a parallel stage holding the four converter steps (by: subagent) and a later sequential stage for the CLI, every step detailed (no `<fill…>` left), and each finished step has a `done:` line naming what was built and its files.
