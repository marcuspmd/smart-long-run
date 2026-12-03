/** `| repeat: N` is part of the sealed contract (D24): dropping or lowering it is a criterion change. */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import * as guard from "../scripts/guard.mjs";
import { parseDone } from "../scripts/state.mjs";
import { project } from "./helpers.mjs";

let p;
afterEach(() => { p?.cleanup(); p = null; });
const done = (extra) => fs.writeFileSync(path.join(p.state, "DONE.md"),
  `## Task-specific\n- [ ] D3 (R1) — stable | verify: \`node check.js\`${extra} | attempts: 0\n- [ ] D4 (R2) — plain | verify: \`node check.js\` | attempts: 0\n`);
const setup = (extra) => {
  p = project();
  p.writeState({ gate: "approved" });
  p.write(".longrun/REQUEST.md", "# Request\n\nx\n");
  done(extra);
  guard.seal(p.state);
};
const kinds = () => guard.check(p.state).violations.map((v) => v.id);

describe("repeat is hashed", () => {
  it("removing | repeat flags the criterion", () => {
    setup(" | repeat: 3");
    assert.deepEqual(kinds(), []);
    done("");
    assert.ok(kinds().includes("criterion_changed:D3"), kinds().join());
    assert.ok(!kinds().includes("criterion_changed:D4"));
  });
  it("lowering 3 to 1 is flagged", () => {
    setup(" | repeat: 3");
    done(" | repeat: 1");
    assert.ok(kinds().includes("criterion_changed:D3"));
  });
  it("a criterion without repeat keeps its old hash", () => {
    setup("");
    const squash = (s) => s.replace(/\s+/g, " ").trim();
    const c = parseDone(p.state).find((x) => x.id === "D4");
    const old = crypto.createHash("sha256").update(`${squash(c.text)}\n${squash(c.verify)}`).digest("hex").slice(0, 16);
    assert.equal(c.hash, old);
  });
});
