# Lens: QA & Testability Strategy

The QA & Testability lens ensures that an implementation plan is verifiable **before** any production code is written. A plan that cannot be tested via automated suites prior to coding leads to brittle implementations, speculative bug fixes, and unverified assumptions.

---

## 1. Test-First Feasibility

- Can automated unit or integration tests be drafted directly from the plan's specification?
- Are the expected inputs, state transitions, and observable outputs clearly defined?
- If the plan contains vague phrases like *"improve error handling"* or *"optimize search performance"*, it fails the testability criterion. Measurable thresholds and specific error codes must be provided.

---

## 2. Observable Behaviors vs. Implementation Details

- **Test Public Interfaces, Not Private Methods**: Does the plan propose asserting on private variables or internal implementation steps? Tests must assert on observable behavior (return values, emitted events, persisted records, response status codes).
- **Brittle Coupling**: Will refactoring an internal helper method break 20 tests even when external behavior remains unchanged?

---

## 3. Test Doubles, Fakes & External Isolation

- **In-Memory Fakes over Network Mocks**: Can external systems (payment gateways, third-party APIs, email delivery) be tested with clean in-memory fakes rather than fragile wire-mocking?
- **No Live Network in Tests**: Reject plans that require live network access, active API keys, or internet connectivity to execute unit or component test suites.
- **Database Fixtures**: Are test fixtures minimal and isolated, or does the plan depend on an enormous global seed dataset?

---

## 4. Edge Cases, Failures & Boundary Scenarios

A robust plan explicitly details how the system behaves under abnormal conditions:
- **Null / Empty Inputs**: What happens when an empty array, null pointer, or missing parameter is passed?
- **Network Timeouts & Remote 500s**: Does the test plan include scenarios where external APIs timeout or return HTTP 500?
- **Idempotency & Duplicate Deliveries**: If an incoming webhook or queue event is received twice, does the plan specify deduplication tests?
- **Boundary Limits**: What happens at the 0, 1, and maximum threshold values?

---

## 5. Regression Footprint & Blast Radius

- What existing test suites might be impacted by changes in public signatures, schema modifications, or middleware logic?
- Does the plan schedule running the full regression test suite or targeted module suites before declaring completion?
- Are manual verification steps clearly separated from automated verification? If a manual test is strictly required (e.g. physical hardware token, external provider sandbox), is it explicitly identified?

