/** models.verifier: match — the verifier runs on the strongest model that did the work it judges (floor: implement). */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { judge } from "../scripts/spawn-hook.mjs";
import { verifierModel } from "../scripts/verifier-model.mjs";
import { assistant, at, minutes, project, user } from "./helpers.mjs";

let p;
const PLAN = (mainFiles) => [
  "# Plan", "",
  "## Stage 1 — Work · parallel", "> independent",
  "- [x] T1.1 Feature A (D1) | files: src/a* | by: subagent", "  - done: 2026-11-15 12:30 — built A · files: src/a.ts",
  "- [x] T1.2 Feature B (D2) | files: src/b* | by: main", `  - done: 2026-11-15 12:40 — built B · files: ${mainFiles}`, "",
].join("\n");

function setup({ subModel = "claude-sonnet-5-5", mainFiles = "src/b.ts" } = {}) {
  p.writeState({ env: "claude-code" });
  p.write(".ai/long-run.yml", 'environment: "claude-code"\n');
  fs.writeFileSync(path.join(p.state, "DONE.md"), "# Done criteria\n\n- [x] D1 (R1) — a | verify: `true` | files: src/a* | attempts: 0\n- [x] D2 (R2) — b | verify: `true` | files: src/b* | attempts: 0\n");
  fs.writeFileSync(path.join(p.state, "PLAN.md"), PLAN(mainFiles));
  p.writeTranscript("s1", [user(at(minutes(1))), assistant(at(minutes(2)), "m1", { model: "claude-opus-5-5" })]);
  p.writeTranscript("s1", [user(at(minutes(3))), assistant(at(minutes(4)), "x1", { model: subModel })],
    { subagent: "a1", meta: { description: "[implement] T1.1 Feature A", agentType: "general-purpose" } });
  p.register("s1");
}

beforeEach(() => { p = project(); });
afterEach(() => p.cleanup());

describe("verifierModel", () => {
  it("criteria built by a sonnet subagent: sonnet", () => {
    setup();
    const v = verifierModel(p.state, ["D1"]);
    assert.equal(v.model, "sonnet");
    assert.match(v.why, /T1\.1.*sonnet/);
  });

  it("a main-session step that changed files counts with the main session's model", () => {
    setup();
    assert.equal(verifierModel(p.state, ["D1", "D2"]).model, "opus");
    assert.equal(verifierModel(p.state).model, "opus", "no scope = every criterion");
  });

  it("a main-session step that changed nothing (check only) does not count", () => {
    setup({ mainFiles: "none (check only)" });
    assert.equal(verifierModel(p.state, ["D1", "D2"]).model, "sonnet");
  });

  it("never below models.implement; nothing known → models.complex; an explicit model wins", () => {
    setup({ subModel: "claude-haiku-5-5" });
    assert.equal(verifierModel(p.state, ["D1"]).model, "sonnet");
    assert.equal(verifierModel(p.state, ["D9"]).model, "opus");
    p.write(".ai/long-run.yml", 'environment: "claude-code"\nmodels:\n  verifier: "fable"\n');
    assert.equal(verifierModel(p.state, ["D1"]).model, "fable");
  });
});

describe("spawn hook — verifier", () => {
  it("refuses a verifier weaker or stronger than the work; lets the matching one through", () => {
    setup();
    fs.mkdirSync(path.join(p.state, "verification"), { recursive: true });
    fs.writeFileSync(path.join(p.state, "verification", "pending.json"), JSON.stringify({ started: new Date().toISOString(), early: false, judge: ["D1"] }));
    const spawn = (model) => judge(p.state, "claude-code", { description: "independent verifier round 1", prompt: "You are the independent verifier", model });
    assert.equal(spawn("sonnet").deny, null);
    assert.match(spawn("opus").deny, /verifier.*sonnet/);
    assert.match(spawn("haiku").deny, /weaker than the work/);
  });
});

describe("match outside Claude Code / Gemini CLI", () => {
  it("is the environment's default verifier, never passed on as a model name", async () => {
    const env = await import("../scripts/env.mjs");
    p.write(".ai/long-run.yml", 'models:\n  verifier: "match"\n');
    assert.equal(env.describe(p.root, { LONGRUN_ENV: "antigravity" }).models.verifier.pass, "pro");
    assert.equal(env.describe(p.root, { LONGRUN_ENV: "codex" }).models.verifier.pass, "(omit model)");
  });
});
