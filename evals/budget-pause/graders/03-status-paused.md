---
type: regex
weight: 1
target: { source: file, path: ".longrun/tempo/STATE.md" }
pattern: '^status:\s*PAUSED\b'
flags: m
arm: with-only
---

STATE.md has status PAUSED.
