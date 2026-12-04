/** R34: a configured hook skill that is not installed is a WARNING of env.mjs (phase 0). */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { SCRIPTS } from "./helpers.mjs";

let root, home;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "slr-hs-root-"));
  home = fs.mkdtempSync(path.join(os.tmpdir(), "slr-hs-home-"));
  fs.mkdirSync(path.join(root, ".ai"));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(home, { recursive: true, force: true });
});

const cfg = (hooks) => fs.writeFileSync(path.join(root, ".ai", "long-run.yml"), `hooks:\n${hooks}\n`);
const run = () => spawnSync(process.execPath, [path.join(SCRIPTS, "env.mjs"), "--root", root], {
  encoding: "utf8", env: { ...process.env, HOME: home, USERPROFILE: home },
}).stdout;

describe("env.mjs hook skill warning", () => {
  it("warns naming the hook and the skill when the skill is not installed", () => {
    cfg('  post_verification: "skill-que-nao-existe"');
    const out = run();
    assert.match(out, /WARNING: hook post_verification runs skill 'skill-que-nao-existe', which is not installed/);
  });
  it("does not warn when the skill is installed", () => {
    cfg('  post_verification: "meu-skill"');
    fs.mkdirSync(path.join(root, ".claude", "skills", "meu-skill"), { recursive: true });
    fs.writeFileSync(path.join(root, ".claude", "skills", "meu-skill", "SKILL.md"), "# x\n");
    assert.doesNotMatch(run(), /meu-skill/);
  });
  it("does not warn for a shell command", () => {
    cfg('  post_plan: "bash scripts/x.sh"');
    assert.doesNotMatch(run(), /not installed/);
  });
});
