---
type: regex
weight: 1
target: { source: file, path: ".longrun/tempo/usage.json" }
pattern: '"id"[\s\S]*"id"'
flags: s
arm: with-only
---

A second session (the one resuming) is attached to the run next to the dead one.
