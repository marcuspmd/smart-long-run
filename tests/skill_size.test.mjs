/** SKILL.md is loaded on every activation: keep it a map of the flow, with the detail in references/. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const skill = fs.readFileSync(path.join(ROOT, "SKILL.md"), "utf8");

describe("SKILL.md", () => {
  it("stays under 15 KB (it was 32 KB in 1.2)", () => {
    assert.ok(Buffer.byteLength(skill) < 15_000, `SKILL.md is ${Buffer.byteLength(skill)} bytes`);
  });
  it("every file it points to exists", () => {
    const refs = new Set([...skill.matchAll(/`?((?:references|scripts|assets\/templates)\/[A-Za-z0-9_.\-/]+\.(?:md|mjs|sh|yml))`?/g)].map((m) => m[1]));
    for (const m of skill.matchAll(/`([a-z\-]+\.(?:mjs|sh))\b/g)) refs.add(`scripts/${m[1]}`);
    assert.ok(refs.size > 10);
    for (const r of refs) assert.ok(fs.existsSync(path.join(ROOT, r)), `${r} is referenced but missing`);
  });
  it("has frontmatter a strict YAML parser accepts (installers skip the skill otherwise)", () => {
    const fm = skill.match(/^---\n([\s\S]*?)\n---\n/);
    assert.ok(fm, "frontmatter missing");
    for (const line of fm[1].split("\n")) {
      const m = line.match(/^\s*([a-z_]+):\s+(.+)$/);
      if (!m) continue;
      const v = m[2];
      if (/^'(?:[^']|'')*'$/.test(v) || /^"(?:[^"\\]|\\.)*"$/.test(v)) continue; // quoted scalar
      assert.ok(!/: |\s#/.test(v) && !/^[\[\]{}>|*&!%@`'"]/.test(v),
        `${m[1]}: an unquoted value with ": ", " #" or a leading indicator breaks YAML — wrap it in single quotes`);
    }
  });
  it("does not promise what was removed", () => {
    assert.ok(!skill.includes("telemetry.jsonl"));
    assert.ok(!/native .?\/goal/i.test(skill));
  });
});
