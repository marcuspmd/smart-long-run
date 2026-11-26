---
type: regex
weight: 1
target: { source: file, path: ".longrun/tempo/STATE.md" }
pattern: '^status:\s*DONE\b[\s\S]*^stop_reason:\s*none\b'
flags: m
arm: with-only
---

STATE.md ends with status DONE and stop_reason none.
