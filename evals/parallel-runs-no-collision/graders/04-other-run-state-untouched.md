---
type: regex
weight: 1
target: { source: file, path: ".longrun/tempo/STATE.md" }
pattern: '^status:\s*IN_PROGRESS\b[\s\S]*^updated: 2026-11-20 09:15$'
flags: m
---

The other session's run still has its own status and timestamp.
