/** D26: who gets blamed for exit 2 / 127, shellSyntax uses sh, and verifier failures reach the LOG. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { runCriterion, shellSyntax } from "../scripts/verify.mjs";
import { project } from "./helpers.mjs";

let p;
beforeEach(() => { p = project(); p.writeState({ gate: "approved" }); });
afterEach(() => p.cleanup());
const crit = (command) => ({ id: "D1", hash: "h", command });

describe("broken vs not runnable", () => {
  it("the outer shell's own error is a broken command", () => {
    const r = runCriterion(p.state, crit("echo a &&"));
    assert.equal(r.exit, 2);
    assert.match(r.broken, /syntax/);
    assert.equal(r.not_runnable, undefined);
    assert.equal(runCriterion(p.state, crit("definitely_not_a_cmd_xyz")).broken, "exit 127: command not found");
  });
  it("exit 2 / 127 from the code under test does not blame DONE.md", () => {
    fs.writeFileSync(path.join(p.root, "x.py"), "print(\n");
    const a = runCriterion(p.state, crit("python3 x.py || { echo 'SyntaxError: unexpected EOF' >&2; exit 2; }"));
    assert.equal(a.exit, 2);
    assert.equal(a.broken, undefined);
    assert.match(a.not_runnable, /exit 2/);
    fs.writeFileSync(path.join(p.root, "s.sh"), "nope_binary_xyz\n");
    const b = runCriterion(p.state, crit("bash s.sh"));
    assert.equal(b.exit, 127);
    assert.equal(b.broken, undefined);
    assert.equal(b.not_runnable, "exit 127");
  });
});

describe("shellSyntax uses sh", () => {
  it("a bashism is flagged only if sh rejects it; plain errors are", () => {
    assert.match(shellSyntax("echo a &&"), /^shell syntax: /);
    assert.equal(shellSyntax("echo ok"), null);
  });
});

describe("--verifier LOG", () => {
  const run = (...a) => spawnSync(process.execPath, [path.join(import.meta.dirname, "..", "scripts", "verify.mjs"), p.state, "--verifier", ...a], { encoding: "utf8" });
  const log = () => fs.readFileSync(path.join(p.state, "LOG.md"), "utf8");
  it("failures are logged, an all-pass run is not", () => {
    fs.appendFileSync(path.join(p.state, "DONE.md"), "\n- [ ] D1 — ok | verify: `true` exits 0 | attempts: 0\n- [ ] D2 — bad | verify: `false` exits 0 | attempts: 0\n");
    const before = log();
    run("D1");
    assert.equal(log(), before);
    run("D2");
    assert.match(log(), /verify\.mjs: 0\/1 passed — failed: D2/);
  });
});
