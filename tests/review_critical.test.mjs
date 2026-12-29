/**
 * The three critical points of the December review:
 *   C1 a DONE the records do not support ends PARTIAL — in STATE.md (stop hook) and in REPORT.md (report.mjs);
 *   C2 without a gate, a provisional criterion cannot vanish quietly, and a corrected one reaches the verifier as before / after;
 *   C3 a request sentence the verifier finds uncovered rejects the round; with gate: assumed a contract round reviews the contract.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import * as guard from "../scripts/guard.mjs";
import { build, effectiveStatus } from "../scripts/report.mjs";
import { parseState } from "../scripts/state.mjs";
import { parseContract, parseVerdict, readContract, readRounds, record, recordContract, requestGap, scope, scopeText } from "../scripts/verification.mjs";
import { project } from "./helpers.mjs";

let p;
beforeEach(() => {
  p = project();
  p.writeState();
});
afterEach(() => p.cleanup());

const done = (text) => fs.writeFileSync(path.join(p.state, "DONE.md"), text);
const log = () => fs.readFileSync(path.join(p.state, "LOG.md"), "utf8");
const ids = () => guard.check(p.state).violations.filter((v) => v.blocking).map((v) => v.id).sort();

describe("C1 — a refused DONE ends PARTIAL", () => {
  const hook = () => {
    const r = p.run("stop-hook.mjs", ["--env", "claude-code"], { input: JSON.stringify({ session_id: "s1", cwd: p.root }) });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim() ? JSON.parse(r.stdout) : null;
  };

  it("the stop hook refuses it twice, then sets PARTIAL with stop_reason done_refused and says why in LOG.md", () => {
    p.register("s1");
    p.writeState({ status: "DONE" });
    done("- [x] D1 — x | verify: by hand | attempts: 0\n- [!] D2 — y | verify: by hand | attempts: 1\n");
    fs.writeFileSync(path.join(p.state, "REPORT.md"), "# Report\n\n**Status: DONE** — all good\n");
    assert.equal(hook().decision, "block");
    assert.equal(hook().decision, "block");
    assert.equal(hook(), null);
    const st = parseState(p.state);
    assert.equal(st.status, "PARTIAL");
    assert.equal(st.stop_reason, "done_refused");
    assert.match(log(), /DONE refused — status set to PARTIAL by the stop hook\n- why: 1 criteria are not passed \(D2\)/);
    const report = fs.readFileSync(path.join(p.state, "REPORT.md"), "utf8");
    assert.match(report, /\*\*Status: PARTIAL\*\* — all good/);
    assert.equal(hook(), null); // PARTIAL is a final status: nothing left to force
  });

  it("gaps that are only about closing (no report yet) do not demote a DONE whose criteria all passed", () => {
    p.register("s1");
    p.writeState({ status: "DONE" });
    done("- [x] D1 — x | verify: by hand | attempts: 0\n");
    for (let i = 0; i < 3; i++) hook();
    assert.equal(parseState(p.state).status, "DONE");
  });

  it("without the hook (Claude app, other agents) the report still says PARTIAL, with the reasons", () => {
    p.writeState({ status: "DONE" });
    done("- [x] D1 — x | verify: by hand | attempts: 0\n- [ ] D2 — y | verify: by hand | attempts: 0\n");
    assert.deepEqual(effectiveStatus(p.state), { status: "PARTIAL", refused: ["D2"] });
    const t = build(p.state);
    assert.match(t, /\*\*Status: PARTIAL \(DONE refused: D2\)\*\*/);
    assert.match(t, /## DONE refused\n\nSTATE.md said DONE[^\n]*\n- D2\n/);
    assert.ok(!t.includes("## Paused") && !t.includes("## Blocker"));
  });

  it("a blocking integrity finding refuses a DONE whose criteria are all [x] (no independent round)", () => {
    p.writeState({ status: "DONE", gate: "approved" });
    done("- [x] D1 — x | verify: by hand | attempts: 0\n");
    guard.seal(p.state);
    assert.deepEqual(effectiveStatus(p.state), { status: "PARTIAL", refused: ["unreviewed"] });
    record(p.state, "- D1: PASSED — read it\n\n## Request × result\n- all covered\n\n## Final verdict\nAPPROVED\n");
    assert.deepEqual(effectiveStatus(p.state), { status: "DONE", refused: [] });
  });

  it("other statuses are reported as they are", () => {
    p.writeState({ status: "BLOCKED" });
    assert.equal(effectiveStatus(p.state).status, "BLOCKED");
  });
});

describe("C2 — provisional criteria after the seal", () => {
  const DONE = "- [ ] D1 (provisional) (R1) — totals match the sheet | verify: `node check.js totals` | attempts: 0\n" +
    "- [ ] D2 (provisional) (R2) — a bad line is skipped and the next one is read | verify: `node check.js bad` | attempts: 0\n";
  beforeEach(() => {
    p.writeState({ gate: "assumed" });
    done(DONE);
    guard.seal(p.state);
  });

  it("the lock keeps the sealed wording of a provisional criterion", () => {
    const lock = guard.readLock(p.state);
    assert.equal(lock.version, 2);
    assert.equal(lock.criteria.D2.text, "(provisional) (R2) — a bad line is skipped and the next one is read");
    assert.equal(lock.criteria.D2.verify, "`node check.js bad`");
  });

  it("removing one is a blocking finding that only an ack with a reason lets through", () => {
    done(DONE.split("\n")[0] + "\n");
    assert.ok(ids().includes("provisional_removed:D2"));
    const v = guard.check(p.state).violations.find((x) => x.id === "provisional_removed:D2");
    assert.equal(v.ackable, true);
    assert.equal(guard.ack(p.state, "provisional_removed:D2", "").ok, false);
    assert.equal(guard.ack(p.state, "provisional_removed:D2", "the user dropped the bad-line case").ok, true);
    assert.ok(!ids().includes("provisional_removed:D2"));
  });

  it("a corrected one holds DONE until a regular round judges the new wording, and the scope gives the verifier before / after", () => {
    done(DONE.replace("a bad line is skipped and the next one is read", "a bad line is skipped"));
    assert.ok(ids().includes("corrected_unjudged:D2"));
    assert.equal(guard.check(p.state).violations.find((x) => x.id === "corrected_unjudged:D2").ackable, false);
    const corrected = guard.correctedProvisional(p.state).get("D2");
    assert.equal(corrected.before.text, "(provisional) (R2) — a bad line is skipped and the next one is read");
    assert.equal(corrected.after.text, "(provisional) (R2) — a bad line is skipped");

    // round 1 judges everything; then a later round carries D2 over: a carried verdict is not a judgement of the new wording
    record(p.state, "- D1: PASSED — ok\n- D2: PASSED — ok\n\n## Final verdict\nAPPROVED\n");
    assert.ok(!ids().includes("corrected_unjudged:D2"));
    done(DONE.replace("a bad line is skipped and the next one is read", "a bad line is ignored"));
    assert.ok(ids().includes("corrected_unjudged:D2"));
    const s = scope(p.state);
    const j = s.judge.find((x) => x.id === "D2");
    assert.ok(j && j.corrected, "the corrected criterion is in the round's scope");
    const text = scopeText(s).join("\n");
    assert.match(text, /D2 was corrected after the seal/);
    assert.match(text, /before: \(provisional\) \(R2\) — a bad line is skipped and the next one is read \| verify: `node check.js bad`/);
    assert.match(text, /after: {2}\(provisional\) \(R2\) — a bad line is ignored/);
    record(p.state, "- D2: PASSED — still demands the bad line be skipped\n\n## Final verdict\nAPPROVED\n");
    assert.ok(!ids().includes("corrected_unjudged:D2"));
    assert.equal(readRounds(p.state).at(-1).hashes.D2.length, 16);
  });

  it("an approved criterion is unchanged by this: still unackable when changed", () => {
    p.writeState({ gate: "approved" });
    done("- [ ] D1 (R1) — x | verify: by hand | attempts: 0\n");
    fs.rmSync(path.join(p.state, guard.LOCK_FILE));
    guard.seal(p.state);
    done("- [ ] D1 (R1) — y | verify: by hand | attempts: 0\n");
    assert.deepEqual(ids(), ["criterion_changed:D1"]);
  });
});

describe("C3 — the request decides the round", () => {
  it("parses the Request × result section: every bullet but \"all covered\" is a gap", () => {
    assert.equal(requestGap("- all covered"), null);
    assert.equal(requestGap("- Tudo coberto"), null);
    assert.equal(requestGap("- none"), null);
    assert.equal(requestGap("prose without a bullet"), null);
    assert.equal(requestGap('- "às vezes vem linha zoada" — no criterion runs a bad line'), '"às vezes vem linha zoada" — no criterion runs a bad line');
    const v = parseVerdict("- D1: PASSED — ok\n\n## Request × result\n- \"export to CSV\" — not met\n\n## General findings\n- none\n\n## Final verdict\nAPPROVED\n");
    assert.deepEqual(v.request, ['"export to CSV" — not met']);
    assert.deepEqual(parseVerdict("- D1: PASSED — ok\n\n## Pedido × resultado\n- tudo coberto\n\n## Final verdict\nAPPROVED\n").request, []);
    assert.deepEqual(parseVerdict("- D1: PASSED — ok\n\n## Final verdict\nAPPROVED\n").request, []); // older answers: nothing to read
  });

  it("an uncovered sentence rejects a regular round even with every criterion PASSED, and holds DONE until a new round finds none", () => {
    p.writeState({ gate: "approved" });
    done("- [x] D1 (R1) — x | verify: by hand | attempts: 0\n");
    guard.seal(p.state);
    const r = record(p.state, "- D1: PASSED — ok\n\n## Request × result\n- \"export to CSV\" — no criterion\n\n## Final verdict\nAPPROVED\n");
    assert.equal(r.rec.final, "REJECTED");
    assert.deepEqual(r.rec.request, ['"export to CSV" — no criterion']);
    assert.equal(parseState(p.state).phase, "rework");
    assert.ok(ids().includes("request_gap"));
    assert.equal(guard.check(p.state).violations.find((v) => v.id === "request_gap").ackable, false);
    assert.match(log(), /request not covered or not met: "export to CSV"/);
    record(p.state, "- D1: PASSED — ok\n\n## Request × result\n- all covered\n\n## Final verdict\nAPPROVED\n");
    assert.ok(!ids().includes("request_gap"));
  });

  it("an early round does not reject for what is not built yet", () => {
    p.writeState({ gate: "approved" });
    done("- [x] D1 (R1) — x | verify: by hand | files: src/** | attempts: 0\n");
    guard.seal(p.state);
    const r = record(p.state, "- D1: PASSED — ok\n\n## Request × result\n- the report is not written yet\n", { early: true });
    assert.equal(r.rec.final, "PARTIAL");
    assert.equal(r.rec.request, undefined);
  });

  describe("contract round (gate: assumed)", () => {
    const ANSWER = "## Request × result\n- \"às vezes vem linha zoada\" — no criterion runs a bad line\n\n## Weak criteria\n- D1: `true` passes on a stub\n";
    beforeEach(() => {
      p.writeState({ gate: "assumed" });
      done("- [ ] D1 (provisional) (R1) — x | verify: `true` | attempts: 0\n");
      guard.seal(p.state);
    });

    it("a run sealed with gate: assumed holds DONE until the contract round is recorded", () => {
      assert.ok(ids().includes("contract_unreviewed"));
      const r = recordContract(p.state, ANSWER, { by: "verifier" });
      assert.equal(r.ok, true);
      assert.deepEqual(readContract(p.state).request, ['"às vezes vem linha zoada" — no criterion runs a bad line']);
      assert.deepEqual(readContract(p.state).weak, ["D1: `true` passes on a stub"]);
      assert.ok(fs.readFileSync(path.join(p.state, "verification", "contract.md"), "utf8").includes("linha zoada"));
      assert.match(log(), /contract round — 1 request gap\(s\), 1 weak criteria/);
      assert.ok(!ids().includes("contract_unreviewed"));
      assert.deepEqual(readRounds(p.state), []); // not a verification round: it counts toward no limit
    });

    it("an answer without the Request × result section is refused", () => {
      assert.equal(parseContract("- D1: PASSED — ok"), null);
      assert.equal(recordContract(p.state, "looks fine to me").ok, false);
      assert.equal(readContract(p.state), null);
    });

    it("the CLI records the answer it is given where no transcript can be read", () => {
      const f = path.join(p.tmp, "contract.md");
      fs.writeFileSync(f, ANSWER);
      const r = p.run("verification.mjs", ["contract", p.state, "--file", f]);
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, /contract round recorded .* 1 request gap\(s\), 1 weak criteria/);
      assert.match(r.stdout, /Fold each into SPEC.md \/ DONE.md now/);
    });

    it("an approved gate needs no contract round, and neither does a lock sealed by an older version", () => {
      p.writeState({ gate: "approved" });
      fs.rmSync(path.join(p.state, guard.LOCK_FILE));
      guard.seal(p.state);
      assert.ok(!ids().includes("contract_unreviewed"));
      p.writeState({ gate: "assumed" });
      fs.rmSync(path.join(p.state, guard.LOCK_FILE));
      guard.seal(p.state);
      const f = path.join(p.state, guard.LOCK_FILE);
      fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, "utf8")), version: 1 }));
      assert.ok(!ids().includes("contract_unreviewed"));
    });
  });
});
