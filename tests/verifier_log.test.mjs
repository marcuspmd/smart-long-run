/** verify.mjs --verifier writes no LOG entry; the round's entry summarizes the verifier's runs (D8). */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { runCriterion } from "../scripts/verify.mjs";
import { markPending, verifierRuns } from "../scripts/verification.mjs";
import { project } from "./helpers.mjs";

let p;
const DONE = `# Done criteria

## Task-specific
- [x] D1 (R1) — a | verify: \`true\` | attempts: 0
- [x] D2 (R2) — b | verify: \`true\` | attempts: 0
- [x] D3 (R3) — c | verify: \`true\` | attempts: 0
`;
const ANSWER = "- D1: PASSED — ran, exit 0\n- D2: PASSED — ran, exit 0\n- D3: FAILED — ran, exit 1\n\nREJECTED (D3)\n";
beforeEach(() => {
  p = project();
  p.writeState({ phase: "verification", gate: "approved" });
  fs.writeFileSync(path.join(p.state, "DONE.md"), DONE);
});
afterEach(() => p.cleanup());
const log = () => fs.readFileSync(path.join(p.state, "LOG.md"), "utf8");

describe("verifier runs in the LOG", () => {
  it("the CLI with --verifier adds no verify.mjs entry; without it, it does", () => {
    const before = log();
    const r = p.run("verify.mjs", ["--verifier", "D1"]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(log(), before);
    const ev = fs.readFileSync(path.join(p.state, "evidence.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.equal(ev.at(-1).by, "verifier");
    // D68 (follow-up 4): ids that all pass write no entry of their own; a run of every criterion does
    p.run("verify.mjs", ["D1", "--force"]);
    assert.equal(log(), before);
    p.run("verify.mjs", ["--force"]);
    assert.match(log(), /verify\.mjs: 3\/3 passed/);
  });
  it("record puts one summary line in the round's entry", () => {
    markPending(p.state);
    runCriterion(p.state, { id: "D1", hash: "h", command: "true" }, { by: "verifier" });
    runCriterion(p.state, { id: "D2", hash: "h", command: "true" }, { by: "verifier" });
    runCriterion(p.state, { id: "D3", hash: "h", command: "false" }, { by: "verifier" });
    runCriterion(p.state, { id: "D3", hash: "h", command: "false" }, { by: "verifier" });
    runCriterion(p.state, { id: "D1", hash: "h", command: "true" }); // not the verifier's
    assert.doesNotMatch(log(), /verify\.mjs:/);
    assert.match(verifierRuns(p.state, { started: "2000-01-01T00:00:00" }), /ran 4 command\(s\) on 3 criteria: 2\/3 passed/);
    const f = path.join(p.tmp, "answer.md");
    fs.writeFileSync(f, ANSWER);
    const r = p.run("verification.mjs", ["record", "--by", "self-check", "--deviation", "test", "--file", f]);
    assert.match(log(), /verifier ran 4 command\(s\) on 3 criteria: 2\/3 passed \(latest run each\)/, r.stdout + r.stderr);
  });
  it("no verifier records, no line", () => {
    runCriterion(p.state, { id: "D1", hash: "h", command: "true" });
    assert.equal(verifierRuns(p.state, null), null);
  });
});
