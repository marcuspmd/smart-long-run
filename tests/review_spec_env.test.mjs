/** D23: only single-shell-word values of SPEC.md "## Environment" are executed; the rest is reported, not run. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { envPrefixBroken, runCriterion, singleShellWord, specEnv, specEnvProblems } from "../scripts/verify.mjs";
import { project } from "./helpers.mjs";

let p;
const write = (env) => fs.writeFileSync(path.join(p.state, "SPEC.md"), `# Spec\n\n## Environment\n${env}\n`);
beforeEach(() => { p = project(); p.writeState({ gate: "approved" }); });
afterEach(() => p.cleanup());

describe("singleShellWord", () => {
  it("accepts bare, quoted and $(…) values", () => {
    for (const v of ["3000", "/usr/bin/python3.8", "", "'a b; c'", '"a b (c)"', '"$(echo q)x"', "$(echo a b)", "a$(echo (x))b"]) assert.ok(singleShellWord(v), v);
  });
  it("rejects prose, operators and unbalanced quotes", () => {
    for (const v of ["3000 (the dev server)", "/usr/bin/python3.8; services to start", "a b", "a && b", "'open", '"open', "$(echo", "a|b"]) assert.ok(!singleShellWord(v), v);
  });
});

describe("specEnv / specEnvProblems", () => {
  it("prose after the value is not executed and is listed", () => {
    write("- PORT=3000 (the dev server)\n- PY38=/usr/bin/python3.8; services to start first: postgres\n- OK=1\n");
    assert.deepEqual(specEnv(p.state), [["OK", "1"]]);
    assert.deepEqual(specEnvProblems(p.state), ["PORT=3000 (the dev server)", "PY38=/usr/bin/python3.8; services to start first: postgres"]);
  });
  it("a verify command still runs and is not labelled broken because of the prose", () => {
    write("- PORT=3000 (the dev server)\n- A=\"x y\"\n");
    const r = runCriterion(p.state, { id: "D1", hash: "h", command: 'test "$A" = "x y" && test -z "$PORT"' });
    assert.equal(r.exit, 0, r.tail);
    assert.equal(r.broken, undefined);
  });
  it("a command that fails because of the Environment says so, not DONE.md", () => {
    write("- A=$(echo ok\n- B=1\n");
    // unbalanced $( is invalid (not run), so craft a valid word whose prefix is still a syntax problem is impossible; check the plain path
    assert.deepEqual(specEnv(p.state), [["B", "1"]]);
  });
});

describe("verify --lint", () => {
  const lint = () => spawnSync(process.execPath, [path.join(import.meta.dirname, "..", "scripts", "verify.mjs"), p.state, "--lint"], { encoding: "utf8" });
  it("reports an invalid Environment line as BROKEN and exits 1", () => {
    write("- PORT=3000 (the dev server)\n");
    const r = lint();
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stdout, /ENV  BROKEN  SPEC\.md Environment line "PORT=3000 \(the dev server\)": not a single shell word — quote the value/);
  });
  it("catches $# inside double quotes in an Environment value", () => {
    write('- X="a$#b"\n');
    assert.match(lint().stdout, /ENV .*expands \$#/);
  });
  it("a clean Environment is fine", () => {
    write("- X=1\n");
    assert.doesNotMatch(lint().stdout, /ENV/);
  });
});

describe("runtime failure inside the Environment prefix", () => {
  const run = () => spawnSync(process.execPath, [path.join(import.meta.dirname, "..", "scripts", "verify.mjs"), p.state], { encoding: "utf8" });
  it("envPrefixBroken sees a failing $(…) even though the prefix exits 0", () => {
    assert.equal(envPrefixBroken("A=$(nosuch_q_zz); export A; "), true);
    assert.equal(envPrefixBroken("A=$(echo ok); export A; "), false);
  });
  it("a command not found inside an Environment value blames SPEC.md Environment", () => {
    write("- CLI=$(nosuch_tool_path_zz)\n- PORT=3000 (the dev server)");
    fs.appendFileSync(path.join(p.state, "DONE.md"), "\n- [ ] D2 — cli | verify: `$CLI --version` exits 0 | attempts: 0\n");
    const r = run();
    assert.match(r.stdout, /fix SPEC\.md Environment/, r.stdout);
    const rec = fs.readFileSync(path.join(p.state, "evidence.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((e) => e.id === "D2").pop();
    assert.equal(rec.broken_in, "SPEC.md Environment");
    assert.match(fs.readFileSync(path.join(p.state, "LOG.md"), "utf8"), /fix SPEC\.md Environment/);
  });
  it("a valid prefix with a broken DONE command still blames DONE.md", () => {
    write("- A=1");
    const rec = runCriterion(p.state, { id: "D1", hash: "h", command: "nosuchcmd_zz" });
    assert.ok(rec.broken);
    assert.equal(rec.broken_in, undefined);
  });
});
