/** D44: openRound ignores a start in the future; record says "no hash" for hashless evidence. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { record } from "../scripts/verification.mjs";
import { openRound } from "../scripts/verify.mjs";
import { project } from "./helpers.mjs";

let q;
beforeEach(() => { q = project(); q.writeState({ phase: "verification" }); });
afterEach(() => q.cleanup());

function pending(offsetMs) {
  fs.mkdirSync(path.join(q.state, "verification"), { recursive: true });
  fs.writeFileSync(path.join(q.state, "verification", "pending.json"), JSON.stringify({ started: new Date(Date.now() + offsetMs).toISOString() }));
}

describe("openRound with a future start", () => {
  it("1 h ahead is not open", () => { pending(3600e3); assert.equal(openRound(q.state), null); });
  it("2 min ahead still counts", () => { pending(120e3); assert.ok(openRound(q.state)); });
});

describe("record: evidence without hash", () => {
  it("does not flip and says no hash", () => {
    fs.writeFileSync(path.join(q.state, "LOG.md"), "# Log\n");
    fs.writeFileSync(path.join(q.state, "DONE.md"), "# Done criteria\n\n## Task-specific\n- [!] D1 — x | verify: `node -e 0` | attempts: 1\n\n## Independent verification\n");
    fs.writeFileSync(path.join(q.state, "evidence.jsonl"), JSON.stringify({ id: "D1", cmd: "node -e 0", exit: 0, at: "2026-12-03T10:00:00-03:00" }) + "\n");
    const r = record(q.state, "- D1: PASSED — ok\n\n## Final verdict\nAPPROVED\n");
    assert.deepEqual(r.flipped, []);
    assert.match(r.notFlipped[0].why, /no hash/);
    assert.match(fs.readFileSync(path.join(q.state, "DONE.md"), "utf8"), /- \[!\] D1 /);
  });
});
