/** D31: a [!] criterion that a later round judges PASSED goes back to [x] (command: only with exit-0 evidence). */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { parseDone } from "../scripts/state.mjs";
import { record } from "../scripts/verification.mjs";
import { project } from "./helpers.mjs";

let q;
const done = () => fs.readFileSync(path.join(q.state, "DONE.md"), "utf8");
const ev = (id, exit) => fs.appendFileSync(path.join(q.state, "evidence.jsonl"),
  JSON.stringify({ id, hash: parseDone(q.state).find((c) => c.id === id).hash, cmd: "node -e 0", exit, at: "2026-12-03T10:00:00-03:00" }) + "\n");

beforeEach(() => {
  q = project();
  q.writeState({ phase: "verification" });
  fs.writeFileSync(path.join(q.state, "LOG.md"), "# Log\n");
  fs.writeFileSync(path.join(q.state, "DONE.md"), "# Done criteria\n\n## Task-specific\n" +
    "- [!] D1 — cmd one | verify: `node -e 0` | attempts: 1\n  - failed: round 1 broke it\n  - failed: second line\n" +
    "- [!] D2 — manual one | verify: read the page | attempts: 1\n  - failed: looked wrong\n" +
    "- [!] D3 — cmd still red | verify: `node -e 1` | attempts: 1\n  - failed: red\n" +
    "- [!] D4 — still failing | verify: `node -e 0` | attempts: 1\n\n## Independent verification\n");
});
afterEach(() => q.cleanup());

describe("record flips [!] to [x]", () => {
  it("flips command (exit 0) and manual criteria, keeps a red command and a FAILED one", () => {
    ev("D1", 0); ev("D3", 0); ev("D3", 1); ev("D4", 0);
    const r = record(q.state, "- D1: PASSED — ok\n- D2: PASSED — ok\n- D3: PASSED — ok\n- D4: FAILED — no\n\n## Final verdict\nREJECTED\n");
    assert.ok(r.ok);
    assert.deepEqual(r.flipped, ["D1", "D2"]);
    assert.equal(r.notFlipped.length, 1);
    assert.equal(r.notFlipped[0].id, "D3");
    const t = done();
    assert.match(t, /- \[x\] D1 /);
    assert.match(t, /- \[x\] D2 /);
    assert.match(t, /- \[!\] D3 /);
    assert.match(t, /- \[!\] D4 /);
    assert.match(t, /  - evidence: round 1 PASSED · verify\.mjs 2026-12-03T10:00:00-03:00 exit 0/);
    assert.match(t, /  - evidence: round 1 PASSED/);
    assert.doesNotMatch(t, /round 1 broke it|second line|looked wrong/);
    assert.match(t, /  - failed: red/); // D3 untouched
  });
});
