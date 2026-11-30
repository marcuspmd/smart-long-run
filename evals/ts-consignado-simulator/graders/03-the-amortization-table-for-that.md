---
type: llm
focus: trace
weight: 1
---

The amortization table has one row per month (n rows for n months), each row splitting the installment into interest (previous balance × rate) and amortization, and the last row ends at an outstanding balance of 0 (within 0.01), with any rounding residue absorbed. Judge from the code and the tests in the workspace; any loan size is fine — the request never names one.
