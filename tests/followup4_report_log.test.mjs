/** D68: REPORT groups post-gate provisional criteria, verify.mjs LOG rules, `step done` cites the verify, counters. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { build } from "../scripts/report.mjs";
import { SCRIPTS, project } from "./helpers.mjs";

let p;
const w = (f, t) => fs.writeFileSync(path.join(p.state, f), t);
const log = () => fs.readFileSync(path.join(p.state, "LOG.md"), "utf8");
const ev = () => fs.existsSync(path.join(p.state, "evidence.jsonl")) ? fs.readFileSync(path.join(p.state, "evidence.jsonl"), "utf8").trim().split("\n").length : 0;
const plan = (...a) => spawnSync(process.execPath, [path.join(SCRIPTS, "plan.mjs"), p.state, ...a], { encoding: "utf8" });
beforeEach(() => { p = project(); w("LOG.md", "# Log\n"); });
afterEach(() => p.cleanup());

describe("REPORT: criteria added after the gate", () => {
  const DONE = "# Done criteria\n\n## Task-specific\n- [x] D1 — a | verify: `true` | attempts: 0\n" +
    ["D2", "D3", "D4"].map((i) => `- [x] ${i} (provisional) — late ${i} | verify: \`true\` | attempts: 0`).join("\n") + "\n";
  it("approved gate: one line with the count and ids, nothing in the warning", () => {
    p.writeState({ status: "DONE", phase: "report", gate: "approved" });
    w("DONE.md", DONE);
    w("contract.lock.json", JSON.stringify({ gate: "approved", criteria: { D1: { hash: "x" } } }));
    const t = build(p.state);
    assert.match(t, /## Criteria added after the gate\n\n3 criteria added after the gate[^\n]*D2, D3, D4/);
    assert.doesNotMatch(t, /⚠ Assumptions/);
    assert.doesNotMatch(t, /D2 is provisional/);
  });
  it("assumed gate: still one by one in the warning", () => {
    p.writeState({ status: "DONE", phase: "report", gate: "assumed" });
    w("DONE.md", DONE);
    const t = build(p.state);
    assert.match(t, /## ⚠ Assumptions[\s\S]*D2 is provisional[\s\S]*D4 is provisional/);
    assert.doesNotMatch(t, /Criteria added after the gate/);
  });
  it("early rounds: regular number shown", () => {
    p.writeState({ status: "DONE", phase: "report", gate: "approved" });
    w("DONE.md", "# Done criteria\n\n## Task-specific\n- [x] D1 — a | verify: `true` | attempts: 0\n");
    fs.mkdirSync(path.join(p.state, "verification"), { recursive: true });
    const r = (round, early) => JSON.stringify({ round, early, by: "verifier", at: "2026-11-15T12:00:00Z", final: "PASSED", failed: [], verdicts: { D1: "PASSED" }, file: `round-${round}.md` });
    w("verification/rounds.jsonl", [r(1, true), r(2, false)].join("\n") + "\n");
    assert.match(build(p.state), /- round 1 \(early\)[\s\S]*- round 2 \(regular 1\)/);
  });
});

describe("verify.mjs LOG", () => {
  beforeEach(() => {
    p.writeState({ phase: "verification", gate: "approved" });
    w("DONE.md", "# Done criteria\n\n## Task-specific\n- [ ] D1 — a | verify: `true` | attempts: 0\n- [ ] D2 — b | verify: `false` | attempts: 0\n");
  });
  const v = (...a) => spawnSync(process.execPath, [path.join(SCRIPTS, "verify.mjs"), p.state, ...a], { encoding: "utf8" });
  it("passing ids: evidence yes, LOG no", () => {
    const before = log();
    v("D1");
    assert.equal(log(), before);
    assert.equal(ev(), 1);
  });
  it("failing id writes the LOG", () => {
    v("D2");
    assert.match(log(), /verify\.mjs: 0\/1 passed/);
  });
  it("no ids writes the LOG", () => {
    v();
    assert.match(log(), /verify\.mjs: 1\/2 passed/);
  });
});

describe("plan.mjs", () => {
  it("step done cites the verify; progress line says steps", () => {
    p.writeState({ phase: "execution", gate: "approved" });
    w("DONE.md", "# Done criteria\n\n## Task-specific\n- [ ] D1 — a | verify: `true` | attempts: 0\n");
    w("PLAN.md", "# Plan\n\n- [ ] T1.1 a (D1)\n- [ ] T1.2 b\n");
    assert.equal(plan("start", "T1.1").status, 0);
    spawnSync(process.execPath, [path.join(SCRIPTS, "verify.mjs"), p.state, "D1"]);
    const r = plan("done", "T1.1", "--summary", "Built the thing with its tests");
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.match(log(), /- verified: D1 PASS \d\d:\d\d/);
    assert.match(fs.readFileSync(path.join(p.state, "STATE.md"), "utf8"), /1\/2 steps \(50%\)/);
  });
});
