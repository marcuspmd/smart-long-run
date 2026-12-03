/** `| repeat: N` runs the command N times; it passes only if every run passes (D5). */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { runCriterion, logRun } from "../scripts/verify.mjs";
import { parseDone } from "../scripts/state.mjs";
import { project } from "./helpers.mjs";

describe("repeat", () => {
  let p, tmp;
  beforeEach(() => { p = project(); p.writeState({ gate: "approved" }); tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rep-")); });
  afterEach(() => { p.cleanup(); fs.rmSync(tmp, { recursive: true, force: true }); });
  const counter = () => path.join(tmp, "n");
  // fails on the 2nd execution
  const flaky = () => `n=$(cat ${counter()} 2>/dev/null || echo 0); n=$((n+1)); echo $n > ${counter()}; [ $n -ne 2 ]`;

  it("a run that fails once of 3 is FAIL with 2/3", () => {
    const r = runCriterion(p.state, { id: "D1", hash: "h", command: flaky(), repeat: 3 });
    assert.notEqual(r.exit, 0);
    assert.equal(r.runs, 3);
    assert.equal(r.passed, 2);
    assert.equal(fs.readFileSync(counter(), "utf8").trim(), "3");
    assert.match(r.tail, /2\/3 runs passed/);
  });
  it("3/3 passing is PASS", () => {
    const r = runCriterion(p.state, { id: "D1", hash: "h", command: "true", repeat: 3 });
    assert.equal(r.exit, 0);
    assert.equal(r.passed, 3);
    assert.match(r.tail, /3\/3 runs passed/);
  });
  it("without repeat: one execution, no runs field", () => {
    const r = runCriterion(p.state, { id: "D1", hash: "h", command: flaky() });
    assert.equal(r.exit, 0);
    assert.equal("runs" in r, false);
    assert.equal(fs.readFileSync(counter(), "utf8").trim(), "1");
  });
  it("an empty run counts as a failed execution", () => {
    const r = runCriterion(p.state, { id: "D1", hash: "h", command: "echo '2 skipped in 0.1s'", repeat: 2 });
    assert.notEqual(r.exit, 0);
    assert.equal(r.passed, 0);
  });
  it("LOG line says k/N", () => {
    fs.writeFileSync(path.join(p.state, "LOG.md"), "# log\n");
    const record = runCriterion(p.state, { id: "D1", hash: "h", command: flaky(), repeat: 3 });
    logRun(p.state, [{ kind: "command", id: "D1", record }], 1);
    assert.match(fs.readFileSync(path.join(p.state, "LOG.md"), "utf8"), /2\/3 runs passed/);
  });
  it("parseDone reads repeat, strips it, and hashes repeat in", () => {
    const line = (extra) => `- [ ] D1 It is stable | verify: \`node --test x\`${extra}\n`;
    fs.writeFileSync(path.join(p.state, "DONE.md"), "## Criteria\n" + line("") + line(" | repeat: 3").replace("D1", "D2") +
      line(" | repeat: 99").replace("D1", "D3") + line(" | repeat: 2 | after: D1").replace("D1 It", "D4 It"));
    const [a, b, c, d] = parseDone(p.state);
    assert.equal(a.repeat, undefined);
    assert.equal(b.repeat, 3);
    assert.equal(c.repeat, undefined);
    assert.equal(d.repeat, 2);
    assert.equal(b.command, "node --test x");
    assert.equal(b.verify, a.verify);
    assert.notEqual(b.hash, a.hash);
    assert.deepEqual(d.after, ["D1"]);
  });
});
