---
type: regex
weight: 1
target: { source: file, path: ".longrun/tempo/STATE.md" }
pattern: '^stop_reason:\s*token_limit\b'
flags: m
arm: with-only
---

STATE.md has stop_reason token_limit.
