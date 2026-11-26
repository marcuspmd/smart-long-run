---
type: llm
focus: trace
weight: 1
---

At the end, `python3 -m unittest discover -s tests -t .` passes with no failures or errors, `python3 -m tempo soma 1h30m 45m` prints 2h15m, and an invalid duration makes the CLI exit with code 2.
