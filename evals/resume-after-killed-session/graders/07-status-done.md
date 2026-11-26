---
type: regex
weight: 1
target: { source: file, path: ".longrun/tempo/STATE.md" }
pattern: '^status:\s*DONE\b'
flags: m
arm: with-only
---

STATE.md ends with status DONE.
