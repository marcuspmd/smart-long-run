/** D58: scope --from refuses an option-like value; a dash after the stage mode; no empty "Stage 0" in REPORT; stop hook honours max_parallel_agents. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import * as guard from "../scripts/guard.mjs";
import { build } from "../scripts/report.mjs";
import { parsePlan } from "../scripts/state.mjs";
import { project } from "./helpers.mjs";

let p;
beforeEach(() => { p = project(); });
afterEach(() => { p?.cleanup(); p = null; });
const writePlan = (txt) => fs.writeFileSync(path.join(p.state, "PLAN.md"), "# Plan\n\n" + txt);

describe("guard scope --from", () => {
  it("a value starting with - exits 2 and git never sees it as an option", () => {
    p.writeState({ gate: "approved" });
    p.write(".longrun/REQUEST.md", "# Request\n\nx\n");
    p.write("a.js", "1\n");
    const g = (...a) => assert.equal(spawnSync("git", a, { cwd: p.root, env: { ...process.env, GIT_AUTHOR_NAME: "a", GIT_AUTHOR_EMAIL: "a@a", GIT_COMMITTER_NAME: "a", GIT_COMMITTER_EMAIL: "a@a" } }).status, 0);
    g("init", "-q"); g("add", "-A"); g("commit", "-q", "-m", "base");
    guard.seal(p.state);
    const r = spawnSync("node", [path.resolve("scripts/guard.mjs"), "scope", p.state, "--from", "--output=x.txt", "a.js"], { cwd: p.root, encoding: "utf8" });
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.ok(!fs.existsSync(path.join(p.root, "x.txt")));
    const r2 = spawnSync("node", [path.resolve("scripts/guard.mjs"), "scope", p.state, "--from=-x", "a.js"], { cwd: p.root, encoding: "utf8" });
    assert.equal(r2.status, 2, r2.stdout + r2.stderr);
  });
});

describe("stage heading with a dash after the mode", () => {
  it("'· paralelo — por arquivo' is parallel; the old cases hold", () => {
    p.writeState();
    writePlan("## Etapa 8 — x · paralelo — por arquivo\n\n- [ ] T8.1 a\n\n## Stage 2 — Base UI· parallel\n\n- [ ] T2.1 b\n\n## Etapa 3 — Base-parallel UI\n\n- [ ] T3.1 c\n");
    const plan = parsePlan(p.state);
    assert.equal(plan.stages.find((s) => s.n === 8)?.mode, "parallel");
    assert.equal(plan.stages.find((s) => s.n === 8)?.name, "x");
    assert.equal(plan.stages.find((s) => s.n === 2)?.mode, "parallel");
    assert.equal(plan.unrecognized.length, 1);
  });
});

describe("REPORT with an unrecognized stage title", () => {
  it("has no Stage 0 / Etapa 0", () => {
    p.writeState();
    writePlan("## Etapa 3 — sem modo\n\n- [ ] T3.1 a\n- [x] T3.2 b\n");
    const md = build(p.state);
    assert.ok(!/(Stage|Etapa) 0\b/.test(md), md);
    assert.match(md, /T3\.1/);
    assert.match(md, /outside a recognized stage|fora de uma etapa reconhecida/);
  });
});

describe("stop hook and max_parallel_agents", () => {
  const stop = () => {
    p.register("s1");
    const r = p.run("stop-hook.mjs", ["--env", "claude-code"], { input: JSON.stringify({ session_id: "s1", transcript_path: "/nope.jsonl", cwd: p.root, hook_event_name: "Stop" }) });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  it("cap reached by running subagents: the turn may end, no 'in this turn'", () => {
    p.writeState();
    p.write(".ai/long-run.yml", "limits:\n  max_parallel_agents: 2\n");
    writePlan("## Stage 1 — work · parallel\n- [~] T1.1 a (D1) | files: a/** | by: subagent\n- [~] T1.2 b | files: b/** | by: subagent\n- [ ] T1.3 c | files: c/** | by: subagent\n");
    const out = stop();
    assert.ok(!(out.startsWith("{") && JSON.parse(out).decision === "block"), out);
    assert.doesNotMatch(out, /in this turn/);
  });
  it("below the cap a ready step still blocks", () => {
    p.writeState();
    p.write(".ai/long-run.yml", "limits:\n  max_parallel_agents: 3\n");
    writePlan("## Stage 1 — work · parallel\n- [~] T1.1 a (D1) | files: a/** | by: subagent\n- [ ] T1.3 c | files: c/** | by: subagent\n");
    const out = stop();
    assert.ok(out.startsWith("{") && JSON.parse(out).decision === "block", out);
  });
});

describe("plan.mjs report with an unrecognized stage title", () => {
  it("prints no Stage 0 either", () => {
    p.writeState();
    writePlan("## Etapa 3 — sem modo\n\n- [ ] T3.1 a\n");
    const r = spawnSync(process.execPath, [path.resolve("scripts/plan.mjs"), p.state, "report"], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(!/(Stage|Etapa) 0\b/.test(r.stdout), r.stdout);
    assert.match(r.stdout, /T3\.1/);
  });
});
