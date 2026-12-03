/** D37: a stale/early pending.json does not hold the stop hook open; criterion after: is criterion ids only. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { parseDone } from "../scripts/state.mjs";
import { project } from "./helpers.mjs";

let p;
beforeEach(() => { p = project(); p.writeState(); p.register("s1"); });
afterEach(() => p.cleanup());
const plan = (...l) => fs.writeFileSync(path.join(p.state, "PLAN.md"), "# Plan\n\n## Stage 1 — work\n" + l.join("\n") + "\n");
const pending = (o) => {
  fs.mkdirSync(path.join(p.state, "verification"), { recursive: true });
  fs.writeFileSync(path.join(p.state, "verification", "pending.json"), JSON.stringify(o));
};
const stop = () => {
  const r = p.run("stop-hook.mjs", ["--env", "claude-code"], { input: JSON.stringify({ session_id: "s1", transcript_path: "/nope.jsonl", cwd: p.root, hook_event_name: "Stop" }) });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
const blocked = (o) => o.startsWith("{") && JSON.parse(o).decision === "block";
const iso = (ms) => new Date(Date.now() - ms).toISOString();

describe("stop hook round state", () => {
  it("stale pending (old started): blocked", () => {
    plan("- [x] T1.1 a (D1) | files: a/** | by: subagent");
    pending({ started: "2020-01-01" });
    for (let i = 0; i < 3; i++) assert.ok(blocked(stop()));
  });
  it("early pending: blocked", () => {
    plan("- [x] T1.1 a (D1) | files: a/** | by: subagent");
    pending({ started: iso(1000), early: true });
    assert.ok(blocked(stop()));
  });
  it("fresh regular pending, all steps done: allowed", () => {
    plan("- [x] T1.1 a (D1) | files: a/** | by: subagent");
    pending({ started: iso(1000) });
    assert.ok(!blocked(stop()));
  });
});

describe("parseDone after:", () => {
  const parse = (line) => {
    fs.writeFileSync(path.join(p.state, "DONE.md"), `# Done\n\n## Criteria\n${line}\n`);
    return parseDone(p.state).find((c) => c.id === "D3");
  };
  it("lowercase ids are normalised", () => {
    assert.deepEqual(parse("- [ ] D3 thing | verify: `true` | after: d1").after, ["D1"]);
  });
  it("step ids do not leak into criterion after", () => {
    assert.deepEqual(parse("- [ ] D3 thing | verify: `true` | after: D1, T1.1 | files: a/**").after, ["D1"]);
  });
});
