---
type: regex
weight: 1
target: { source: file, path: ".longrun/tempo/usage.json" }
pattern: '"id"[\s\S]*"id"'
flags: s
match: not_contains
---

No second session was attached to the other session's run.
