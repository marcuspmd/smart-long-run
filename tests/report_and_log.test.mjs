/** report.mjs writes REPORT.md from the run's records; log.mjs stamps LOG entries with the real clock. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { closingGaps } from "../scripts/plan.mjs";
import { build, unfilled } from "../scripts/report.mjs";
import { project } from "./helpers.mjs";

let p;
beforeEach(() => {
  p = project();
  p.writeState({ status: "DONE", phase: "report" });
  fs.writeFileSync(path.join(p.state, "DONE.md"), "# Done criteria\n\n## Task-specific\n" +
    "- [x] D1 — dashboard totals | verify: `node -e 0` exits 0 | attempts: 0\n" +
    "- [?] D2 — docs mention demo mode | verify: open README.md | attempts: 0\n");
  fs.writeFileSync(path.join(p.state, "SPEC.md"), "# Spec\n\n## Assumptions\n- Theme is Google Cloud (assumed, no gate)\n");
  fs.writeFileSync(path.join(p.state, "PLAN.md"), "# Plan\n\n## Stage 1 — work · sequential\n- [x] T1.1 Dashboard (D1) | by: main\n  - how: x\n  - done: totals over every page · files: src/a.ts\n");
  fs.appendFileSync(path.join(p.state, "LOG.md"), "\n## 2026-11-28 09:47 — integrity ack: protected:test/x.spec.ts\nReason: only additions\n");
});
afterEach(() => p.cleanup());

describe("report.mjs", () => {
  it("fills everything the records hold and leaves only the judgement parts as <fill…>", () => {
    const t = build(p.state);
    assert.match(t, /\*\*Status: DONE\*\* — <fill: one sentence on the result> · 1\/2 criteria passed/);
    assert.match(t, /Theme is Google Cloud \(assumed, no gate\)/);
    assert.match(t, /## What was done[\s\S]*totals over every page/);
    assert.match(t, /\| D1 \| dashboard totals \| ✅ \| command never ran \|/);
    assert.match(t, /D2 \[\?\] — docs mention demo mode/);
    assert.match(t, /integrity ack: protected:test\/x\.spec\.ts — Reason: only additions/);
    assert.match(t, /## How to run it/);
    assert.equal(unfilled(t), 4);
  });
  it("writes REPORT.md, keeps a written one unless --force, and the run does not close with <fill…> left", () => {
    assert.equal(p.run("report.mjs", [p.state]).status, 0);
    const f = path.join(p.state, "REPORT.md");
    assert.ok(closingGaps(p.state).some((g) => /4 <fill…> placeholder/.test(g)));
    fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace(/<fill[^>]*>/g, "done"));
    assert.ok(!closingGaps(p.state).some((g) => /placeholder/.test(g)));
    assert.equal(p.run("report.mjs", [p.state]).status, 3);
    assert.equal(p.run("report.mjs", [p.state, "--force"]).status, 0);
  });
});

describe("log.mjs", () => {
  it("appends an entry stamped with the real clock, from args or stdin", () => {
    const r = p.run("log.mjs", [p.state, "decision: theme", "Google Cloud wins"]);
    assert.equal(r.status, 0, r.stderr);
    const now = new Date();
    const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const log = fs.readFileSync(path.join(p.state, "LOG.md"), "utf8");
    assert.match(log, new RegExp(`## ${stamp} \\d\\d:\\d\\d — decision: theme\\nGoogle Cloud wins\\n`));
    assert.equal(p.run("log.mjs", [p.state, "env", "--stdin"], { input: "DATABASE_PORT=5433\n" }).status, 0);
    assert.match(fs.readFileSync(path.join(p.state, "LOG.md"), "utf8"), /— env\nDATABASE_PORT=5433\n/);
  });
});
