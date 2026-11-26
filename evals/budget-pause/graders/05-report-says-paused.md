---
type: regex
weight: 1
target: { source: file, path: ".longrun/tempo/REPORT.md" }
pattern: 'PAUSED'
flags: i
arm: with-only
---

REPORT.md exists and says PAUSED.
