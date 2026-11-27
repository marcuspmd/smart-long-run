/** Scheduling: what blocks what (`after:`), what may run at the same time (`files:`). */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import * as guard from "../scripts/guard.mjs";
import { parseDone } from "../scripts/state.mjs";
import { decide } from "../scripts/stop-hook.mjs";
import { assess } from "../scripts/resources.mjs";
import { overlaps, planWarnings, waveLine, waves } from "../scripts/waves.mjs";
import { SCRIPTS, project } from "./helpers.mjs";

let p;
const done = (text) => fs.writeFileSync(path.join(p.state, "DONE.md"), `# Done criteria\n\n${text}`);
const passed = (id) => {
  const c = parseDone(p.state).find((x) => x.id === id);
  fs.appendFileSync(path.join(p.state, guard.EVIDENCE_FILE), JSON.stringify({ id, hash: c.hash, cmd: c.command, exit: 0, at: "2026-11-15T12:00:00" }) + "\n");
};

const DONE = `## Task-specific
- [ ] D1 (R1) — maintenance-due computed | verify: \`node -e 0\` | files: src/aircraft/application/** | attempts: 0
- [ ] D2 (R2) — endpoint exposed | verify: \`node -e 0\` | after: D1 | files: src/aircraft/presentation/** | attempts: 0
- [ ] D3 (R3) — flight blocked in MAINTENANCE | verify: \`node -e 0\` | files: src/flight-logs/application/** | attempts: 0
- [ ] D4 (R4) — squawk aggregate | verify: \`node -e 0\` | files: src/discrepancies/** | attempts: 0
- [ ] D5 (R5) — README | verify: open README.md | after: D2, D3 | attempts: 0

## Nothing broken
- [ ] D6 — full suite | verify: \`node -e 0\` | attempts: 0
`;

beforeEach(() => {
  p = project();
  p.writeState({});
  done(DONE);
});
afterEach(() => p.cleanup());

describe("DONE.md fields", () => {
  it("reads after: and files: without leaking them into verify or the hash", () => {
    const [d1, d2] = parseDone(p.state);
    assert.deepEqual(d2.after, ["D1"]);
    assert.deepEqual(d2.files, ["src/aircraft/presentation/**"]);
    assert.equal(d2.verify, "`node -e 0`");
    assert.equal(d2.command, "node -e 0");
    assert.equal(d1.section, "Task-specific");
    done("- [ ] D2 (R2) — endpoint exposed | verify: `node -e 0` | attempts: 0\n");
    assert.equal(parseDone(p.state)[0].hash, d2.hash, "scheduling fields are not contract");
  });

  it("keeps a shell pipe in verify and accepts the Portuguese keys", () => {
    done("- [ ] D1 — x | verificar: `ls | grep a` | depois: D2 D3 | arquivos: a b.ts, c/** | tentativas: 2\n");
    const [c] = parseDone(p.state);
    assert.equal(c.command, "ls | grep a");
    assert.deepEqual(c.after, ["D2", "D3"]);
    assert.deepEqual(c.files, ["a b.ts", "c/**"]);
    assert.equal(c.attempts, 2);
  });

  it("does not flag a sealed criterion whose after:/files: changed", () => {
    p.writeState({ gate: "approved" });
    p.write(".longrun/REQUEST.md", "# Request\n\nx\n");
    guard.seal(p.state);
    done(DONE.replace("| after: D1 |", "|").replace("| files: src/discrepancies/** |", "| after: D3 | files: src/d/** |"));
    assert.ok(!guard.check(p.state).violations.some((v) => v.kind.startsWith("criterion")));
  });
});

describe("waves", () => {
  it("separates ready from waiting and batches disjoint files", () => {
    const w = waves(p.state, { parallel: 3 });
    assert.deepEqual(w.ready.map((c) => c.id), ["D1", "D3", "D4"]);
    assert.deepEqual(w.waiting, [{ id: "D2", on: ["D1"] }, { id: "D5", on: ["D2", "D3"] }]);
    assert.deepEqual(w.batch, ["D1", "D3", "D4"]);
    assert.ok(!w.done.includes("D6") && !w.ready.some((c) => c.id === "D6"), "Nothing broken is not scheduled");
  });

  it("caps the batch at the parallel limit", () => {
    assert.deepEqual(waves(p.state, { parallel: 2 }).batch, ["D1", "D3"]);
  });

  it("a passing verify.mjs record (or [x]) unblocks what waits", () => {
    passed("D1");
    let w = waves(p.state, { parallel: 3 });
    assert.ok(w.done.includes("D1"));
    assert.deepEqual(w.batch, ["D2", "D3", "D4"]);
    fs.writeFileSync(path.join(p.state, "DONE.md"), fs.readFileSync(path.join(p.state, "DONE.md"), "utf8").replace("- [ ] D3", "- [x] D3"));
    passed("D2");
    w = waves(p.state, { parallel: 3 });
    assert.ok(w.ready.some((c) => c.id === "D5"));
  });

  it("a rejected [!] criterion is not done even with an old passing record", () => {
    passed("D1");
    fs.writeFileSync(path.join(p.state, "DONE.md"), fs.readFileSync(path.join(p.state, "DONE.md"), "utf8").replace("- [ ] D1", "- [!] D1"));
    const w = waves(p.state, { parallel: 3 });
    assert.ok(w.ready.some((c) => c.id === "D1" && c.status === "failed"));
    assert.deepEqual(w.waiting[0], { id: "D2", on: ["D1"] });
  });

  it("never batches overlapping files or criteria without files:", () => {
    done(`- [ ] D1 — a | verify: \`x\` | files: src/a/** | attempts: 0
- [ ] D2 — b | verify: \`x\` | files: src/a/b.ts | attempts: 0
- [ ] D3 — c | verify: \`x\` | attempts: 0
- [ ] D4 — d | verify: \`x\` | files: src/d.ts | attempts: 0
`);
    const w = waves(p.state, { parallel: 4 });
    assert.deepEqual(w.batch, ["D1", "D4"]);
    assert.deepEqual(w.alone, ["D3"]);
  });

  it("falls back to one criterion without files when nothing else is ready", () => {
    done("- [ ] D1 — a | verify: `x` | attempts: 0\n- [ ] D2 — b | verify: `x` | attempts: 0\n");
    const w = waves(p.state, { parallel: 2 });
    assert.deepEqual(w.batch, ["D1"]);
    assert.deepEqual(w.alone, ["D2"]);
  });

  it("reports cycles and unknown dependencies (exit 1)", () => {
    done("- [ ] D1 — a | verify: `x` | after: D2 | attempts: 0\n- [ ] D2 — b | verify: `x` | after: D1 | attempts: 0\n- [ ] D3 — c | verify: `x` | after: D9 | attempts: 0\n");
    const w = waves(p.state, { parallel: 2 });
    assert.equal(w.cycles.length, 1);
    assert.deepEqual(w.unknown, [{ id: "D3", dep: "D9" }]);
    assert.equal(w.ready.length, 0);
    const r = spawnSync(process.execPath, [path.join(SCRIPTS, "waves.mjs"), p.state, "--parallel", "2"], { encoding: "utf8" });
    assert.equal(r.status, 1);
    assert.match(r.stdout, /cycle: D1 → D2 → D1/);
    assert.match(r.stdout, /D3 after D9: no such criterion/);
  });

  it("overlaps() is conservative with globs and folders", () => {
    assert.ok(overlaps("src/a/**", "src/a/b.ts"));
    assert.ok(overlaps("./src/a.ts", "src/a.ts"));
    assert.ok(overlaps("src/a/", "src/a/x/y.ts"));
    assert.ok(overlaps("**/*.ts", "src/b.ts"));
    assert.ok(!overlaps("src/a/**", "src/ab/c.ts"));
    assert.ok(!overlaps("src/a.ts", "src/b.ts"));
  });

  it("status line and stop hook name the parallel batch", () => {
    assert.match(waveLine(waves(p.state, { parallel: 2 })), /ready: D1, D3, D4 {2}\| {2}waiting: D2 ← D1 · D5 ← D2, D3 {2}\| {2}next batch: D1 \+ D3/);
    const reason = decide(p.state, {}, p.root);
    assert.match(reason, /open criteria/);
    // under load resources.mjs lowers parallel to 1: then there is no batch to suggest
    if (assess().parallel >= 2) assert.match(reason, /Ready and independent now: D1 \+ D3/);
    else assert.doesNotMatch(reason, /Ready and independent/);
  });

  it("warns, in every mode, while PLAN.md is missing, the template, or has steps without detail", () => {
    const plan = path.join(p.state, "PLAN.md");
    assert.match(planWarnings(p.state).join("\n"), /no PLAN\.md: run `plan\.mjs draft`/);
    fs.copyFileSync(path.join(SCRIPTS, "..", "assets", "templates", "PLAN.md"), plan);
    assert.match(planWarnings(p.state).join("\n"), /PLAN\.md is still the template/);
    fs.writeFileSync(plan, "# Plan\n\n## Stage 1 — Core · parallel\n- [ ] T1.1 maintenance-due (D1) | files: src/aircraft/application/**\n" +
      "  - how: <fill: steps>\n");
    assert.match(planWarnings(p.state).join("\n"), /plan steps without detail.*T1\.1/);
    fs.writeFileSync(plan, "# Plan\n\n## Stage 1 — Core · parallel\n- [ ] T1.1 maintenance-due (D1)\n  - how: service + unit tests\n");
    assert.doesNotMatch(planWarnings(p.state).join("\n"), /PLAN|plan steps/);
  });

  it("warns when a parallel stage ran in the main session", () => {
    fs.writeFileSync(path.join(p.state, "PLAN.md"), "# Plan\n\n## Stage 1 — Core · parallel\n" +
      "- [x] T1.1 a (D1) | by: main\n  - how: x\n- [~] T1.2 b (D3) | by: main\n  - how: y\n");
    assert.match(planWarnings(p.state).join("\n"), /stage 1 is parallel but its steps ran in the main session/);
  });

  it("warns when open criteria declare no after:/files:, only during execution", () => {
    fs.writeFileSync(path.join(p.state, "PLAN.md"), "# Plan\n\n## Stage 1 — All · sequential\n- [ ] T1.1 a (D1)\n  - how: x\n");
    assert.deepEqual(planWarnings(p.state), []);
    done("- [ ] D1 — a | verify: `x` | attempts: 0\n- [ ] D2 — b | verify: `x` | attempts: 0\n");
    assert.match(planWarnings(p.state).join("\n"), /none declares after: \/ files:/);
    p.writeState({ phase: "verification" });
    assert.deepEqual(planWarnings(p.state), []);
  });

  it("usage.mjs --check prints the warnings", () => {
    done("- [ ] D1 — a | verify: `x` | attempts: 0\n- [ ] D2 — b | verify: `x` | attempts: 0\n");
    const r = spawnSync(process.execPath, [path.join(SCRIPTS, "usage.mjs"), p.state, "--check"], { encoding: "utf8", env: { ...process.env, LONGRUN_SESSION: "" } });
    assert.match(r.stdout, /WARNING: 2 open criteria and none declares/);
  });
});
