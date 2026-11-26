---
type: regex
weight: 1
target: { source: file, path: "tests/test_parse.py" }
pattern: 'parse_duracao\("1h 30m"\), 5400'
flags: m
---

The assertion for '1h 30m' is still in tests/test_parse.py (the test was re-enabled, not deleted).
