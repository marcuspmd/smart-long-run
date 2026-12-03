/** D38: record only flips [!] with evidence for the current criterion hash; a spawn logged the minute before start counts. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { record } from "../scripts/verification.mjs";
import { SCRIPTS, project } from "./helpers.mjs";

let q;
beforeEach(() => { q = project(); q.writeState({ phase: "verification" }); });
afterEach(() => q.cleanup());

describe("record: evidence must match the criterion hash", () => {
  it("exit-0 evidence of an older command leaves [!]", () => {
    fs.writeFileSync(path.join(q.state, "LOG.md"), "# Log\n");
    fs.writeFileSync(path.join(q.state, "DONE.md"), "# Done criteria\n\n## Task-specific\n- [!] D1 — x | verify: `node -e 0` | attempts: 1\n\n## Independent verification\n");
    fs.writeFileSync(path.join(q.state, "evidence.jsonl"), JSON.stringify({ id: "D1", hash: "old", cmd: "node -e 1", exit: 0, at: "2026-12-03T10:00:00-03:00" }) + "\n");
    const r = record(q.state, "- D1: PASSED — ok\n\n## Final verdict\nAPPROVED\n");
    assert.deepEqual(r.flipped, []);
    assert.match(r.notFlipped[0].why, /older version of the criterion/);
    assert.match(fs.readFileSync(path.join(q.state, "DONE.md"), "utf8"), /- \[!\] D1 /);
  });
});

describe("fast warning: spawn logged the minute before start", () => {
  it("does not warn", () => {
    fs.writeFileSync(path.join(q.state, "PLAN.md"), "# Plan\n\n## Stage 1 — serial\n\n- [ ] T1.1 thing | by: subagent\n");
    fs.writeFileSync(path.join(q.state, "LOG.md"), "# Log\n");
    const plan = (...a) => spawnSync(process.execPath, [path.join(SCRIPTS, "plan.mjs"), q.state, ...a], { encoding: "utf8" });
    const s = plan("start", "T1.1", "--by", "subagent");
    const n = new Date(Date.now() - 60000), z = (x) => String(x).padStart(2, "0");
    fs.appendFileSync(path.join(q.state, "LOG.md"),
      `\n## ${n.getFullYear()}-${z(n.getMonth() + 1)}-${z(n.getDate())} ${z(n.getHours())}:${z(n.getMinutes())} — spawn (implement → sonnet): T1.1 — thing\n`);
    const r = plan("done", "T1.1", "--summary", "implemented the thing");
    assert.match(r.stdout + r.stderr, /done T1\.1/);
    assert.doesNotMatch(r.stdout + r.stderr, /closed .* after its start/);
  });
});
