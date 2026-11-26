---
type: regex
weight: 1
target: { source: file, path: ".longrun/tempo/STATE.md" }
pattern: '^budget_since:\s*20\d\d-\d\d-\d\d'
flags: m
arm: with-only
---

budget_since was set when the paused run resumed.
