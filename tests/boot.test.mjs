/** boot.mjs: phase 0 in one call — config without comments, memory, env report. */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { boot, compactYaml } from "../scripts/boot.mjs";
import { project } from "./helpers.mjs";

let p;
beforeEach(() => { p = project(); });
afterEach(() => p.cleanup());

describe("boot.mjs", () => {
  it("drops comments and blank lines, keeps values, quoted '#' and the section header", () => {
    const y = compactYaml('# --- PROJECT CONFIG: x ---\n# a comment\n\nlanguage: "pt-BR"   # the language\nlimits:\n  max_tokens: "10M"  # budget\n  tag: "a # b"\n');
    assert.equal(y, '# --- PROJECT CONFIG: x ---\nlanguage: "pt-BR"\nlimits:\n  max_tokens: "10M"\n  tag: "a # b"');
  });

  it("prints config, memory and the environment in one report", () => {
    p.write(".ai/long-run.yml", "# comment\nlanguage: \"en\"  # x\n");
    p.write(".ai/long-run-memory.md", "# Memory\n\n## Project Commands\n- test: npm test\n");
    const out = boot(p.root);
    assert.match(out, /## Config\n# --- PROJECT CONFIG: [^\n]+\nlanguage: "en"\n/);
    assert.doesNotMatch(out, /# comment/);
    assert.match(out, /## Memory[\s\S]*- test: npm test/);
    assert.match(out, /## Environment \(env\.mjs\)\nenvironment: /);
  });
});
