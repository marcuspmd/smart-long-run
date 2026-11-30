---
type: llm
focus: trace
weight: 1
---

The installment is computed with the Price formula PMT = P·i / (1 − (1+i)^−n) (or an algebraically equivalent form) and rounded to cents — e.g. 10000 at 1.99% a month over 24 months gives 528.11. Judge from the code in the workspace and any run in the trace: the request never gives this example, so the agent need not have run it. FAIL only if the formula or the rounding is wrong.
