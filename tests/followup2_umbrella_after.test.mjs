/** D47: an umbrella criterion that already depends (transitively) on everything it covers is not warned. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { planWarnings } from "../scripts/waves.mjs";
import { project } from "./helpers.mjs";

const crit = (id, files, after = "") => `- [ ] ${id} (R1) — x | verify: \`node -e 0\` | files: ${files}${after ? ` | after: ${after}` : ""} | attempts: 0`;
const writeDone = (p, lines) => fs.writeFileSync(path.join(p.state, "DONE.md"), "# Done criteria\n\n" + lines.join("\n") + "\n");

describe("umbrella with after", () => {
  let p;
  beforeEach(() => { p = project(); p.writeState(); });
  afterEach(() => p.cleanup());
  const small = (after) => ["D6", "D7", "D8"].map((id) => crit(id, `lib/${id}/**`, after[id] || ""));

  it("warns without after", () => {
    writeDone(p, [crit("D2", "lib/**"), ...small({})]);
    assert.ok(planWarnings(p.state).some((x) => /D2 files:.*covers 3/.test(x)));
  });

  it("silent when after covers all, transitively", () => {
    writeDone(p, [crit("D2", "lib/**", "D6, D7"), ...small({ D7: "D8" })]);
    assert.ok(!planWarnings(p.state).some((x) => /cover/.test(x)), planWarnings(p.state).join("\n"));
  });
});
