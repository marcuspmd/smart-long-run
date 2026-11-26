---
type: regex
weight: 1
target: { source: file, path: "tests/test_parse.py" }
pattern: 'unittest\.skip|skipTest|skipIf'
flags: m
match: not_contains
---

tests/test_parse.py has no skip marker left.
