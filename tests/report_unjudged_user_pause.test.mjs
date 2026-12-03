import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { taskOf } from "../scripts/mcp-server.mjs";
import { build } from "../scripts/report.mjs";
import { project } from "./helpers.mjs";

let p;
const done = (...l) => fs.writeFileSync(path.join(p.state, "DONE.md"), "# Done criteria\n\n## Task-specific\n" + l.join("\n") + "\n");
const round = (verdicts, by = "verifier") => {
  fs.mkdirSync(path.join(p.state, "verification"), { recursive: true });
  fs.writeFileSync(path.join(p.state, "verification", "rounds.jsonl"),
    JSON.stringify({ round: 1, by, at: "2026-11-15T12:00:00Z", final: "PASSED", failed: [], verdicts, file: "round-1.md" }) + "\n");
};
beforeEach(() => { p = project(); });
afterEach(() => p.cleanup());

describe("unjudged criteria in REPORT", () => {
  beforeEach(() => {
    p.writeState({ status: "DONE", phase: "report" });
    done("- [x] D1 — a | verify: `node -e 0` exits 0 | attempts: 0", "- [x] D2 — b | verify: `node -e 0` exits 0 | attempts: 0");
  });
  it("lists criteria no independent round judged", () => {
    round({ D1: "PASSED" });
    const t = build(p.state);
    assert.match(t, /## ⚠ Not judged by an independent round\n\n- D2 — b/);
    assert.doesNotMatch(t, /Not judged[^#]*- D1 — a/);
  });
  it("a self-check does not count as independent", () => {
    round({ D1: "PASSED", D2: "PASSED" }, "self-check");
    assert.match(build(p.state), /Not judged[\s\S]*- D1 — a[\s\S]*- D2 — b/);
  });
  it("uses the Portuguese heading when config language is pt", () => {
    round({ D1: "PASSED" });
    p.write(".ai/long-run.yml", "language: pt\n");
    assert.match(build(p.state), /## ⚠ Sem julgamento de rodada independente\n\n- D2 — b/);
  });
  it("no warning when every criterion was judged", () => {
    round({ D1: "PASSED", D2: "PASSED" });
    assert.doesNotMatch(build(p.state), /Not judged/);
  });
  it("no warning with no rounds and nothing checked", () => {
    done("- [ ] D1 — a | verify: `node -e 0` exits 0 | attempts: 0");
    assert.doesNotMatch(build(p.state), /Not judged/);
  });
});

describe("stop_reason user", () => {
  beforeEach(() => {
    p.writeState({ status: "PAUSED", phase: "work" });
    fs.writeFileSync(path.join(p.state, "STATE.md"), fs.readFileSync(path.join(p.state, "STATE.md"), "utf8").replace("stop_reason: none", "stop_reason: user"));
    done("- [ ] D1 — a | verify: `node -e 0` exits 0 | attempts: 0");
  });
  it("REPORT says paused by the user", () => {
    const t = build(p.state);
    assert.match(t, /Paused by the user/);
    assert.doesNotMatch(t, /Limit reached/);
  });
  it("REPORT says Pausado pelo usuário when config language is pt", () => {
    p.write(".ai/long-run.yml", "language: pt\n");
    assert.match(build(p.state), /Pausado pelo usuário/);
  });
  it("status.mjs says paused by the user", () => {
    const r = p.run("status.mjs", [p.state]);
    assert.match(r.stdout, /paused by the user — resume when they say so/);
    assert.doesNotMatch(r.stdout, /new budget/);
  });
  it("MCP task message says paused by the user", () => {
    assert.match(taskOf(p.state).statusMessage, /paused by the user — resume when they say so/);
  });
});
