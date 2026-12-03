/** "context handoff skipped" with the same reason is logged once per run (D11); repeats only reach the console. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { SCRIPTS, project, assistant, at } from "./helpers.mjs";

let p;
const plan = (...args) => spawnSync(process.execPath, [path.join(SCRIPTS, "plan.mjs"), p.state, ...args], { encoding: "utf8" });
const log = () => fs.readFileSync(path.join(p.state, "LOG.md"), "utf8");
const count = () => (log().match(/context handoff skipped:/g) || []).length;

beforeEach(() => {
  p = project();
  p.writeState({ phase: "plan" });
  fs.writeFileSync(path.join(p.state, "LOG.md"), "# Log\n");
  fs.writeFileSync(path.join(p.state, "DONE.md"), [
    "# Done criteria", "", "## Task-specific",
    "- [ ] D1 (R1) — a | verify: `node -e 0` | files: a/** | attempts: 0",
    "- [ ] D2 (R2) — b | verify: `node -e 0` | after: D1 | files: b/** | attempts: 0",
    "- [ ] D3 (R3) — c | verify: `node -e 0` | after: D2 | files: c/** | attempts: 0", ""].join("\n"));
  plan("draft");
  p.register("s1");
  p.writeTranscript("s1", [assistant(at(0), "m1", { cr: 200_000 })]);
});
afterEach(() => p.cleanup());

describe("handoff skipped, once per reason", () => {
  it("the same reason on a second step is not logged again, and says so on the console", () => {
    const tasks = [...fs.readFileSync(path.join(p.state, "PLAN.md"), "utf8").matchAll(/^\s*- \[.\] (T\d+\.\d+)/gm)].map((m) => m[1]);
    const [a, b, c] = [...new Set(tasks)];
    assert.ok(a && b && c, tasks.join());
    let r = plan("start", a, "--by", "main", "--deviation", "x");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(count(), 1);
    r = plan("start", b, "--by", "main", "--deviation", "x");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(count(), 1, "same reason: still one entry");
    assert.match(r.stdout, new RegExp(`\\[plan\\] context handoff skipped again for ${b} \\(same reason as before, not logged\\)`));
    r = plan("start", c, "--by", "main", "--deviation", "y");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(count(), 2, "a different reason is logged");
  });
});
