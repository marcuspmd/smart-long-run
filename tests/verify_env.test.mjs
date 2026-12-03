/** `NAME=value` lines of SPEC.md "## Environment" reach every verify command; the seal covers that section. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import * as guard from "../scripts/guard.mjs";
import { runCriterion, specEnv } from "../scripts/verify.mjs";
import { project } from "./helpers.mjs";

let p;
const SPEC = (env) => `# Spec\n\n## Goal\nx\n\n## Environment\n${env}\n\n## Other\nFOO=ignored\n`;
const ENV = "<!-- note -->\n- FOO=bar\n- `BAZ=\"$(echo q)x\"`\nsome prose\n";
const crit = (command) => ({ id: "D1", hash: "h", command });
const writeSpec = (env) => fs.writeFileSync(path.join(p.state, "SPEC.md"), SPEC(env));

beforeEach(() => {
  p = project();
  p.writeState({ gate: "approved" });
});
afterEach(() => p.cleanup());

describe("specEnv", () => {
  it("reads NAME=value lines, bullets and backticks, ignoring comments, prose and other sections", () => {
    writeSpec(ENV);
    assert.deepEqual(specEnv(p.state), [["FOO", "bar"], ["BAZ", '"$(echo q)x"']]);
  });
  it("no section, or only an HTML comment: nothing", () => {
    assert.deepEqual(specEnv(p.state), []);
    writeSpec("<!-- FOO=bar -->");
    assert.deepEqual(specEnv(p.state), []);
  });
  it("accepts ## Ambiente", () => {
    fs.writeFileSync(path.join(p.state, "SPEC.md"), "## Ambiente\nA=1\n");
    assert.deepEqual(specEnv(p.state), [["A", "1"]]);
  });
});

describe("runCriterion", () => {
  it("passes the variables (with $(...) and quotes) to the command; records names only", () => {
    writeSpec(ENV);
    const r = runCriterion(p.state, crit('test "$FOO$BAZ" = barqx'));
    assert.equal(r.exit, 0, r.tail);
    assert.deepEqual(r.env, ["FOO", "BAZ"]);
    assert.equal(r.cmd, 'test "$FOO$BAZ" = barqx');
  });
  it("without the section: unchanged, no env in the record", () => {
    writeSpec("<!-- FOO=bar -->");
    const r = runCriterion(p.state, crit('test -z "$FOO"'));
    assert.equal(r.exit, 0);
    assert.equal(r.env, undefined);
  });
});

describe("guard: env-changed", () => {
  const ids = () => guard.check(p.state).violations.map((v) => v.id);
  it("changing the section after the seal is a non-ackable finding", () => {
    writeSpec(ENV);
    guard.seal(p.state);
    assert.ok(!ids().includes("env-changed"));
    writeSpec(ENV.replace("FOO=bar", "FOO=other"));
    const v = guard.check(p.state).violations.find((x) => x.id === "env-changed");
    assert.ok(v);
    assert.equal(v.kind, "env-changed");
    assert.equal(v.ackable, false);
  });
  it("an old lock without env_sha raises nothing", () => {
    writeSpec(ENV);
    guard.seal(p.state);
    const f = path.join(p.state, "contract.lock.json");
    const lock = JSON.parse(fs.readFileSync(f, "utf8"));
    delete lock.env_sha;
    fs.writeFileSync(f, JSON.stringify(lock));
    writeSpec("X=1");
    assert.ok(!ids().includes("env-changed"));
  });
});
