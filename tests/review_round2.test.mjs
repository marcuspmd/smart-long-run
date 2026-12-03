import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, beforeEach, describe, it } from "node:test";
import { emptyRun, envPrefixBroken, runCriterion } from "../scripts/verify.mjs";
import { project } from "./helpers.mjs";

let p;
beforeEach(() => { p = project(); p.writeState({ gate: "approved" }); });
afterEach(() => p.cleanup());

describe("broken_in blame", () => {
  it("a skipped invalid Environment line does not take the blame", () => {
    fs.writeFileSync(path.join(p.state, "SPEC.md"), "# Spec\n\n## Environment\n- PORT=3000 (the dev server)\n");
    const r = runCriterion(p.state, { id: "D1", hash: "h", command: "nosuchcmd_zz" });
    assert.ok(r.broken);
    assert.notEqual(r.broken_in, "SPEC.md Environment");
    assert.ok(!/fix SPEC\.md Environment/.test(JSON.stringify(r)));
  });
  it("the prefix check runs in the project root, whatever the caller's cwd", () => {
    const tool = path.join(path.dirname(p.state), "tool.sh");
    fs.writeFileSync(tool, "#!/bin/sh\necho v\n", { mode: 0o755 });
    fs.writeFileSync(path.join(p.state, "SPEC.md"), "# Spec\n\n## Environment\n- X=$(./tool.sh)\n");
    fs.writeFileSync(path.join(p.state, "DONE.md"), "# Done\n\n- [ ] D1 — x | verify: `test \"$X\" = v && nosuchcmd_zz` exits 0 | attempts: 0\n");
    const out = spawnSync(process.execPath, [path.join(import.meta.dirname, "..", "scripts", "verify.mjs"), path.resolve(p.state)], { encoding: "utf8", cwd: os.tmpdir() });
    const rec = fs.readFileSync(path.join(p.state, "evidence.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((e) => e.id === "D1").pop();
    assert.ok(rec.broken, out.stdout);
    assert.notEqual(rec.broken_in, "SPEC.md Environment");
    assert.ok(!/fix SPEC\.md Environment/.test(out.stdout + out.stderr));
  });
  it("envPrefixBroken blames a prefix that fails and not a healthy one", () => {
    assert.equal(envPrefixBroken("A=(; export A; "), true);
    assert.equal(envPrefixBroken("A=1; export A; "), false);
    assert.equal(envPrefixBroken(""), false);
  });
});

describe("emptyRun", () => {
  it("vitest and jest all skipped", () => {
    assert.ok(emptyRun(" Test Files  1 skipped (1)\n      Tests  3 skipped (3)\n"));
    assert.ok(emptyRun("Tests:       3 skipped, 3 total\n"));
    assert.ok(emptyRun("Tests:       1 todo, 2 skipped, 3 total\n"));
  });
  it("any pass count means tests ran", () => {
    assert.equal(emptyRun("      Tests  2 passed | 1 skipped (3)\n"), null);
    assert.equal(emptyRun("Tests:       1 skipped, 2 passed, 3 total\n"), null);
  });
  it("ANSI-coloured pytest no tests ran", () => {
    assert.ok(emptyRun("\x1b[33m============ no tests ran in 0.01s ============\x1b[0m\n"));
  });
});
