/** D29: the stop hook lets the turn end when main only waits (subagents / open round); parsePlan reads `after:` as a field. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { parsePlan } from "../scripts/state.mjs";
import { project } from "./helpers.mjs";

let p;
beforeEach(() => { p = project(); p.writeState(); p.register("s1"); });
afterEach(() => p.cleanup());
const plan = (...lines) => fs.writeFileSync(path.join(p.state, "PLAN.md"), "# Plan\n\n## Stage 1 — work · parallel\n" + lines.join("\n") + "\n");
const stop = () => {
  const r = p.run("stop-hook.mjs", ["--env", "claude-code"], { input: JSON.stringify({ session_id: "s1", transcript_path: "/nope.jsonl", cwd: p.root, hook_event_name: "Stop" }) });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
const blocked = (out) => out.startsWith("{") && JSON.parse(out).decision === "block";
const openRound = () => {
  fs.mkdirSync(path.join(p.state, "verification"), { recursive: true });
  fs.writeFileSync(path.join(p.state, "verification", "pending.json"), JSON.stringify({ started: new Date().toISOString(), early: false }));
};

describe("stop hook idle", () => {
  it("only subagents in progress and nothing ready: allowed, says what it waits on", () => {
    plan("- [~] T1.1 a (D1) | files: a/** | by: subagent", "- [~] T1.2 b | files: b/** | by: subagent", "- [ ] T2.1 c | after: T1.1 | files: c/** | by: subagent");
    const out = stop();
    assert.ok(!blocked(out), out);
    assert.match(out, /waiting on subagents \(T1\.1, T1\.2\)/);
  });
  it("a ready step: blocked", () => {
    plan("- [~] T1.1 a (D1) | files: a/** | by: subagent", "- [ ] T1.2 b | files: b/** | by: subagent");
    assert.ok(blocked(stop()));
  });
  it("a step in progress by main: blocked", () => {
    plan("- [~] T1.1 a (D1) | files: a/** | by: main", "- [~] T1.2 b | files: b/** | by: subagent");
    assert.ok(blocked(stop()));
  });
  it("round open with every step done: allowed", () => {
    plan("- [x] T1.1 a (D1) | files: a/** | by: subagent");
    openRound();
    assert.ok(!blocked(stop()));
  });
  it("every step done and no round open: blocked", () => {
    plan("- [x] T1.1 a (D1) | files: a/** | by: subagent");
    assert.ok(blocked(stop()));
  });
});

describe("parsePlan after:", () => {
  it("keeps after: out of the title so the criteria still parse", () => {
    plan("- [ ] T8.4 docs (D27) | after: T8.1, T8.2 | files: docs/** | by: subagent");
    const t = parsePlan(p.state).tasks[0];
    assert.equal(t.title, "docs (D27)");
    assert.deepEqual(t.criteria, ["D27"]);
    assert.deepEqual(t.after, ["T8.1", "T8.2"]);
    assert.deepEqual(t.files, ["docs/**"]);
    assert.equal(t.by, "subagent");
  });
});
