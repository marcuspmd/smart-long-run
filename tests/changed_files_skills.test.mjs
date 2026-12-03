/** changedFiles ignores the vendored skill dirs (D12): a skill updated mid-run is not the run's work. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { afterEach, beforeEach, describe, it } from "node:test";
import { changedFiles } from "../scripts/plan.mjs";
import { project } from "./helpers.mjs";

let p;
beforeEach(() => {
  p = project();
  p.writeState({ gate: "approved" });
});
afterEach(() => p.cleanup());

describe("changedFiles skill dirs", () => {
  it("only src/a.js is listed", () => {
    spawnSync("git", ["init", "-q"], { cwd: p.root });
    spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "base"], { cwd: p.root });
    for (const f of [".agents/skills/x/SKILL.md", ".claude/skills/y/a.md", ".codex/skills/z/b.md", ".gemini/skills/w/c.md", "src/a.js"]) p.write(f, "x\n");
    assert.deepEqual(changedFiles(p.state).map((f) => f.path), ["src/a.js"]);
  });
});
