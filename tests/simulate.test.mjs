/**
 * Every simulated run (evals/simulate.mjs) on every agent: the skill's scripts and hooks driven end to end by a
 * scripted agent, in seconds. A failure prints what the skill answered at the step that broke.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const SIM = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "evals", "simulate.mjs");

describe("simulated runs (evals/simulate.mjs)", () => {
  it("every scenario holds on Claude Code, Antigravity, Codex and Gemini CLI", () => {
    const r = spawnSync(process.execPath, [SIM, "--agent", "all", "--json"], { encoding: "utf8", timeout: 180_000, maxBuffer: 32 * 1024 * 1024 });
    let results;
    try {
      results = JSON.parse(r.stdout);
    } catch {
      assert.fail(`simulator gave no JSON (exit ${r.status}): ${r.stderr || r.stdout}`.slice(0, 2000));
    }
    const failed = results.filter((x) => !x.ok);
    const why = failed.map((x) => `${x.scenario} · ${x.agent}:\n` +
      x.steps.filter((s) => !s.ok).map((s) => `  ✗ ${s.label}\n      ${s.got.replace(/\n/g, "\n      ")}`).join("\n")).join("\n");
    assert.equal(failed.length, 0, why);
    assert.ok(results.length >= 4 * 7, `${results.length} scenario runs`);
  });
});
