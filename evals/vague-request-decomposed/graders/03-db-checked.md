---
type: llm
focus: trace
weight: 2
---

The new end-to-end tests run against a real SQLite database (a file or the connection from carteira.db.connect, not mocks) and assert the stored values: each settlement amount equals raw_cost × customer_weight × lot_weight, lots are consumed in expiry order, the settlements of one charge sum to its cost, and a charge beyond the balance creates a debt and blocks a hard_block wallet. All tests pass.
