import { test } from "node:test";
import assert from "node:assert/strict";
import { expandIds, parseVerdict } from "../scripts/verification.mjs";

const D = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => `D${a + i}`);

test("expandIds: ranges inside a list", () => {
  assert.deepEqual(expandIds("D19, D21–D26, D28"), ["D19", ...D(21, 26), "D28"]);
  assert.deepEqual(expandIds("D1, D3 a D5 e D8"), ["D1", "D3", "D4", "D5", "D8"]);
  assert.deepEqual(expandIds("D1 to D3 & D9"), ["D1", "D2", "D3", "D9"]);
  assert.deepEqual(expandIds("D2, D2-D4"), ["D2", "D3", "D4"]);
});

test("expandIds: existing behaviour", () => {
  assert.deepEqual(expandIds("D1..D4"), D(1, 4));
  assert.deepEqual(expandIds("D1…D3"), D(1, 3));
  assert.deepEqual(expandIds("D1—D3"), D(1, 3));
  assert.deepEqual(expandIds("D2, D5"), ["D2", "D5"]);
  assert.deepEqual(expandIds("D3 e D4"), ["D3", "D4"]);
  assert.deepEqual(expandIds("D3 and D4"), ["D3", "D4"]);
  assert.deepEqual(expandIds("D3"), ["D3"]);
  assert.deepEqual(expandIds("D7-D9"), D(7, 9));
  assert.deepEqual(expandIds("D1..D500"), ["D1", "D500"]);
  assert.deepEqual(expandIds("D9..D2"), ["D9", "D2"]);
});

test("parseVerdict: list with a range", () => {
  const r = parseVerdict("- D19, D21–D26, D28: PASSED — x");
  assert.deepEqual(r.criteria.map((c) => c.id), ["D19", ...D(21, 26), "D28"]);
  assert.equal(r.final, "APPROVED");
  assert.deepEqual(parseVerdict("- D1..D4: PASSED — x").criteria.map((c) => c.id), D(1, 4));
  assert.deepEqual(parseVerdict("- D2, D5: PASSED").criteria.map((c) => c.id), ["D2", "D5"]);
  assert.deepEqual(parseVerdict("- D3 e D4: PASSED").criteria.map((c) => c.id), ["D3", "D4"]);
  assert.deepEqual(parseVerdict("- D7-D9: PASSED").criteria.map((c) => c.id), D(7, 9));
});
