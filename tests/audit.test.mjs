/** audit.mjs: spawns against the LOG.md spawn lines. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { spawnFindings, spawnLog } from "../scripts/audit.mjs";
import { project } from "./helpers.mjs";

let p;
afterEach(() => {
  p?.cleanup();
  p = null;
});

const sub = (id) => ({ provider: "claude", id });

describe("audit: spawn log", () => {
  it("reads every class/model pair of a spawn line, with the step ids it names", () => {
    p = project();
    fs.writeFileSync(path.join(p.state, "LOG.md"), "# Log\n\n" +
      "## 2026-11-28 16:15 — spawn (implement → sonnet): T1.1 · spawn (mechanical → haiku): T1.2\n\n" +
      "## 2026-11-28 18:18 — spawn (complex → opus): T5.1; (implement → sonnet): T5.2\n\n" +
      "## 2026-11-28 18:20 — spawn (verifier → opus): verifier — round 3\n");
    assert.deepEqual(spawnLog(p.state).map((e) => [e.kind, e.model, e.ids]), [
      ["implement", "sonnet", ["T1.1"]], ["mechanical", "haiku", ["T1.2"]],
      ["complex", "opus", ["T5.1"]], ["implement", "sonnet", ["T5.2"]], ["verifier", "opus", []],
    ]);
  });

  it("flags a subagent step with no spawn line, and one that ran on another model than logged", () => {
    p = project();
    fs.writeFileSync(path.join(p.state, "LOG.md"), "# Log\n\n## 2026-11-28 16:15 — spawn (implement → sonnet): T1.1 · spawn (complex → opus): T1.2\n");
    const u = { subagents: [
      { ...sub("a1"), model: "claude-opus-5-5" }, { ...sub("a2"), model: "claude-opus-5-5" }, { ...sub("a3"), model: "claude-opus-5-5" },
    ] };
    const steps = [
      { id: "T1.1", subagent: sub("a1") }, { id: "T1.2", subagent: sub("a2") }, { id: "T2.1", subagent: sub("a3") },
      { id: "T3.1", subagent: undefined },
    ];
    const r = spawnFindings(p.state, steps, u);
    assert.deepEqual(r.unlogged, [{ id: "T2.1", actual: "claude-opus-5-5" }]);
    assert.deepEqual(r.mismatched.map((m) => [m.id, m.want]), [["T1.1", "sonnet"]], "T1.2 was logged complex → opus");
  });
});
