/** R5 — max_rounds counts the regular rounds since the last follow-up reopening, and the output shows the run total. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { budgetLines, VERIFICATION_DIR } from "../scripts/verification.mjs";
import { project } from "./helpers.mjs";
import { fmtLocal, isoLocal } from "../scripts/lib.mjs";

let p;
beforeEach(() => {
  p = project();
  p.writeState({ phase: "verification", gate: "approved" });
  fs.writeFileSync(path.join(p.state, "STATE.md"), fs.readFileSync(path.join(p.state, "STATE.md"), "utf8") + "\nmax_rounds: 5\n");
});
afterEach(() => p.cleanup());

const H = 3_600_000;
const base = Date.now() - 100 * H;
const writeRounds = (list) => {
  const dir = path.join(p.state, VERIFICATION_DIR);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "rounds.jsonl"), list.map((r, i) => JSON.stringify({
    round: i + 1, final: "REJECTED", failed: ["D1"], early: false, ...r,
  })).join("\n") + "\n");
};
const at = (h) => isoLocal(new Date(base + h * H));
const followUp = (h, n = 1) =>
  fs.appendFileSync(path.join(p.state, "LOG.md"), `\n## ${fmtLocal(new Date(base + h * H))} — follow-up ${n} — reopened: new request\n`);
const rec = { final: "REJECTED", failed: ["D1"] };

describe("round limit since follow-up", () => {
  it("6 rounds before the follow-up, 1 after, max 5: no block, shows 1/5 and total 7", () => {
    writeRounds([0, 1, 2, 3, 4, 5].map((h) => ({ at: at(h) })).concat([{ at: at(20) }]));
    followUp(10);
    const out = budgetLines(p.state, rec).join("\n");
    assert.ok(!out.includes("⛔"), out);
    assert.match(out, /1\/5/);
    assert.match(out, /follow-up 1/);
    assert.match(out, /total 7/);
  });
  it("no follow-up: 5/5 rejected is blocked", () => {
    writeRounds([0, 1, 2, 3, 4].map((h) => ({ at: at(h) })));
    const out = budgetLines(p.state, rec).join("\n");
    assert.ok(out.includes("⛔"), out);
    assert.match(out, /5\/5/);
  });
  it("5 rejected rounds after the follow-up: blocked", () => {
    writeRounds([0, 1, 2].map((h) => ({ at: at(h) })).concat([20, 21, 22, 23, 24].map((h) => ({ at: at(h) }))));
    followUp(10);
    const out = budgetLines(p.state, rec).join("\n");
    assert.ok(out.includes("⛔"), out);
    assert.match(out, /5\/5/);
    assert.match(out, /total 8/);
  });
  it("uses the last follow-up", () => {
    writeRounds([0, 1, 2, 3, 4, 20, 21, 30].map((h) => ({ at: at(h) })));
    followUp(10, 1);
    followUp(25, 2);
    const out = budgetLines(p.state, rec).join("\n");
    assert.ok(!out.includes("⛔"), out);
    assert.match(out, /1\/5 since follow-up 2/);
  });
  it("early rounds are counted from the whole run, not from the reopening", () => {
    writeRounds([0, 1, 2, 3, 4, 5].map((h) => ({ at: at(h) }))
      .concat([6, 7].map((h) => ({ at: at(h), early: true })), [{ at: at(20) }]));
    followUp(10);
    const out = budgetLines(p.state, rec).join("\n");
    assert.match(out, /\(\+2 early, not counted\)/);
    assert.match(out, /1\/5/);
  });
});
