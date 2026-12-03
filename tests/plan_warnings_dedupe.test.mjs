/** R10: plan warnings are not repeated — id-list subsets, test globs, one umbrella line. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import * as usage from "../scripts/usage.mjs";
import { planWarnings } from "../scripts/waves.mjs";
import { project } from "./helpers.mjs";

const crit = (id, files) => `- [ ] ${id} (R1) — x | verify: \`node -e 0\` | files: ${files} | attempts: 0`;
const writeDone = (p, lines) => fs.writeFileSync(path.join(p.state, "DONE.md"), "# Done criteria\n\n" + lines.join("\n") + "\n");
const plan = (ids) => "# Plan\n\n## Stage 1 — serial\n\n" +
  ids.map((id) => `- [ ] ${id} — step\n`).join("") + "\n";

describe("planWarnings umbrellas", () => {
  let p;
  beforeEach(() => { p = project(); p.writeState(); });
  afterEach(() => p.cleanup());

  it("several umbrellas become one line", () => {
    const small = ["D6", "D7", "D8", "D9"].map((id) => crit(id, `src/${id}/**`));
    writeDone(p, [crit("D2", "src/**"), crit("D3", "src/**"), crit("D4", "src/**"), ...small]);
    const u = planWarnings(p.state).filter((x) => /files:.*cover/.test(x));
    assert.equal(u.length, 1, u.join("\n"));
    assert.match(u[0], /^D2, D3, D4 files: cover \d+ other criteria each/);
  });

  it("a single umbrella keeps its own line", () => {
    const small = ["D6", "D7", "D8"].map((id) => crit(id, `lib/${id}/**`));
    writeDone(p, [crit("D2", "lib/**"), ...small]);
    const u = planWarnings(p.state).filter((x) => /covers \d+ other/.test(x));
    assert.equal(u.length, 1);
    assert.match(u[0], /^D2 files: lib\/\*\* covers 3 other criteria/);
  });

  it("test globs neither make an umbrella nor get covered", () => {
    const small = ["D6", "D7", "D8"].map((id) => crit(id, `tests/${id}/**`));
    writeDone(p, [crit("D2", "tests/**"), ...small, crit("D9", "src/a/**, tests/**")]);
    assert.ok(!planWarnings(p.state).some((x) => /cover/.test(x)), planWarnings(p.state).join("\n"));
    writeDone(p, [crit("D2", "src/**, tests/**"), crit("D6", "src/a/**, **/*.test.*"), crit("D7", "src/b/**, test_*.py"),
      crit("D8", "src/c/**, **/__tests__/**"), crit("D9", "**/*.spec.*")]);
    const u = planWarnings(p.state).filter((x) => /cover/.test(x));
    assert.equal(u.length, 1);
    assert.match(u[0], /covers 3 other/); // D9 (test-only) is not counted
  });
});

describe("budgetCheck dedupe", () => {
  let p;
  beforeEach(() => { p = project(); p.writeState(); p.register("s1"); });
  afterEach(() => p.cleanup());
  const run = (opts = {}) => usage.budgetCheck(p.state, { session: { id: "s1" }, ...opts });
  const vague = (ids) => fs.writeFileSync(path.join(p.state, "PLAN.md"), plan(ids));

  it("a warning whose ids were all shown is not repeated in full", async () => {
    vague(["T1.4", "T1.5", "T1.6"]);
    const a = await run();
    assert.ok(a.some((l) => /^WARNING: plan steps without detail.*T1\.4, T1\.5, T1\.6/.test(l)), a.join("\n"));
    vague(["T1.5", "T1.6"]);
    const b = await run();
    assert.ok(!b.some((l) => /^WARNING: plan steps/.test(l)), b.join("\n"));
    assert.ok(b.some((l) => l.startsWith("WARNING (still open, shown before): ")));
    vague(["T1.5", "T2.1"]);
    const c = await run();
    assert.ok(c.some((l) => /^WARNING: plan steps without detail.*T2\.1/.test(l)), c.join("\n"));
    const all = await run({ allWarnings: true });
    assert.ok(all.some((l) => /^WARNING: plan steps/.test(l)));
  });
});
