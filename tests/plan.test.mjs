/** The plan: stages (parallel / sequential) drafted from DONE.md, progress, and what each step delivered. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { changedFiles, closingGaps, overHandoff, progress, progressLine, reportMarkdown } from "../scripts/plan.mjs";
import { parsePlan } from "../scripts/state.mjs";
import { decide } from "../scripts/stop-hook.mjs";
import { overlaps, schedule } from "../scripts/waves.mjs";
import { SCRIPTS, project, assistant, at } from "./helpers.mjs";

let p;
const done = (text) => fs.writeFileSync(path.join(p.state, "DONE.md"), `# Done criteria\n\n## Task-specific\n${text}`);
const plan = (...args) => spawnSync(process.execPath, [path.join(SCRIPTS, "plan.mjs"), p.state, ...args], { encoding: "utf8" });
const read = (n) => fs.readFileSync(path.join(p.state, n), "utf8");

// a shared base, then independent features, then one step that needs two of them
const DONE = [
  "- [ ] D1 (R1) — shared schemas | verify: `node -e 0` | files: packages/shared/** | attempts: 0",
  "- [ ] D2 (R2) — aircraft page | verify: `node -e 0` | after: D1 | files: apps/web/src/features/aircraft* | attempts: 0",
  "- [ ] D3 (R3) — auth page | verify: `node -e 0` | after: D1 | files: apps/web/src/features/auth* | attempts: 0",
  "- [ ] D4 (R4) — audit page | verify: `node -e 0` | after: D1 | files: apps/web/src/features/audit/** | attempts: 0",
  "- [ ] D5 (R5) — status modal | verify: `node -e 0` | after: D2, D3 | files: apps/web/src/features/aircraft/components/Modal* | attempts: 0",
  "",
].join("\n");

beforeEach(() => {
  p = project();
  p.writeState({ phase: "plan" });
  fs.writeFileSync(path.join(p.state, "LOG.md"), "# Log\n");
  done(DONE);
});
afterEach(() => p.cleanup());

describe("file overlap", () => {
  it("a glob inside a name stays in that name (features/aircraft* is not features/auth*)", () => {
    assert.equal(overlaps("apps/web/src/features/aircraft*", "apps/web/src/features/auth*"), false);
    assert.equal(overlaps("src/components/Header*", "src/components/StatusBadge*"), false);
    assert.equal(overlaps("apps/web/src/features/aircraft*", "apps/web/src/features/aircraft/components/X*"), true);
    assert.equal(overlaps("src/a", "src/ab/**"), false);
    assert.equal(overlaps("apps/web/**", "apps/web/src/x.ts"), true);
  });
});

describe("schedule", () => {
  it("mixes sequential and parallel stages in dependency order", () => {
    const s = schedule(p.state, { parallel: 3 });
    assert.deepEqual(s.stages.map((x) => [x.mode, x.ids]), [
      ["sequential", ["D1"]],
      ["parallel", ["D2", "D3", "D4"]],
      ["sequential", ["D5"]],
    ]);
    assert.deepEqual(s.stages[2].after, ["D2", "D3"]);
  });

  it("splits a level wider than the limit and merges consecutive sequential steps", () => {
    const s = schedule(p.state, { parallel: 2 });
    assert.deepEqual(s.stages.map((x) => [x.mode, x.ids]), [
      ["sequential", ["D1"]],
      ["parallel", ["D2", "D3"]],
      ["sequential", ["D4", "D5"]],
    ]);
  });
});

describe("plan.mjs", () => {
  it("drafts PLAN.md with stages, steps, files, who runs them and placeholders to detail", () => {
    const r = plan("draft", "--parallel", "3");
    assert.equal(r.status, 0, r.stderr);
    const pl = parsePlan(p.state);
    assert.deepEqual(pl.stages.map((s) => s.mode), ["sequential", "parallel", "sequential"]);
    assert.deepEqual(pl.stages[1].tasks.map((t) => [t.id, t.criteria[0], t.by]), [["T2.1", "D2", "subagent"], ["T2.2", "D3", "subagent"], ["T2.3", "D4", "subagent"]]);
    assert.deepEqual(pl.tasks[0].files, ["packages/shared/**"]);
    assert.ok(pl.tasks.every((t) => t.placeholder), "steps start with <fill…> to be detailed");
    assert.match(pl.stages[1].why, /one subagent per step/);
    assert.match(read("LOG.md"), /plan drafted: 3 stage\(s\), 1 parallel/);
    assert.equal(plan("draft").status, 2, "does not overwrite a real plan without --force");
  });

  it("start / done keep STATE.md, LOG.md and the percentage on the real step", () => {
    plan("draft", "--parallel", "3");
    let r = plan("start", "T1.1");
    assert.equal(r.status, 0, r.stderr);
    assert.match(read("STATE.md"), /^phase: execution/m);
    assert.match(read("STATE.md"), /## In progress\nStage 1\/3 \(sequential\) · 0\/5 steps \(0%\)\n- T1\.1/);
    assert.equal(plan("done", "T1.1").status, 2, "--summary is required");
    assert.equal(plan("done", "T1.1", "--summary", "ok").status, 2, "a real summary, not a word");
    r = plan("done", "T1.1", "--summary", "Zod schemas for aircraft and flights exported", "--files", "packages/shared/src/aircraft.ts");
    assert.equal(r.status, 0, r.stderr);
    assert.match(read("PLAN.md"), /- \[x\] T1\.1[^\n]*\n(?:\s+- [^\n]*\n)*\s+- done: \d{4}-\d\d-\d\d \d\d:\d\d — Zod schemas for aircraft and flights exported · files: packages\/shared\/src\/aircraft\.ts/);
    assert.match(read("LOG.md"), /step done: T1\.1[^\n]*\n- what: Zod schemas/);
    const pr = progress(p.state);
    assert.equal(pr.pct, 20);
    assert.deepEqual(pr.stage, { n: 2, index: 2, of: 3, name: "D2 + D3 + D4", mode: "parallel" });
    assert.deepEqual(pr.next.map((t) => t.id), ["T2.1", "T2.2", "T2.3"]);
    assert.match(read("STATE.md"), /## Next step\n- T2\.1[^\n]*\n- T2\.2[^\n]*\n- T2\.3[^\n]*\n\(in parallel: one subagent per step, same turn\)/);
    r = plan("start", "T2.1");
    assert.match(r.stdout, /ready too \(their dependencies are done, files disjoint\): start T2\.2, T2\.3 in this same turn/);
    assert.match(progressLine(progress(p.state)), /steps 1\/5 \(20%\) · stage 2\/3 parallel — D2 \+ D3 \+ D4 · now: T2\.1 \(subagent\) · ready now: T2\.2, T2\.3/);
  });

  it("start snapshots the phase change for usage and logs the plan that runs; done logs how long the step took", () => {
    plan("draft", "--parallel", "3");
    // the agent fills the skeleton in: the plan that runs differs from the drafted one
    fs.writeFileSync(path.join(p.state, "PLAN.md"), read("PLAN.md").replace(/<fill:[^>]*>/g, "detailed"));
    p.register("s1"); // usage.json exists: checkpoint() writes the snapshot there
    let r = plan("start", "T1.1");
    assert.equal(r.status, 0, r.stderr);
    const meta = p.meta();
    assert.deepEqual(meta.phases.map((x) => x.phase), ["execution"], "the phase is recorded when it changes, not at the end of the turn");
    assert.match(read("LOG.md"), /plan final: 3 stage\(s\), 1 parallel, 5 step\(s\)\n- stage 1[^\n]*\(sequential\): T1\.1\n- stage 2[^\n]*\(parallel\): T2\.1 \+ T2\.2 \+ T2\.3/);
    r = plan("done", "T1.1", "--summary", "shared schemas exported for the web app", "--files", "packages/shared/x.ts");
    assert.equal(r.status, 0, r.stderr);
    assert.match(read("LOG.md"), /step done: T1\.1[^\n]*\n(?:- [^\n]*\n)*- took: \d+s \(start → done\)/);
    assert.match(r.stdout, /T1\.1 closed \d+s after its start\. If its work was done during another step, say so in --summary/);
    r = plan("start", "T2.1");
    assert.equal((read("LOG.md").match(/plan final:/g) || []).length, 1, "logged once, when execution starts");
  });

  it("done prints the budget check itself: no separate usage.mjs --check call", () => {
    plan("draft", "--parallel", "3");
    plan("start", "T1.1");
    const r = plan("done", "T1.1", "--summary", "shared schemas exported for the web app", "--files", "packages/shared/x.ts");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^budget: (OK|WARN|EXCEEDED|NONE) — /m);
  });

  it("past limits.handoff_context a step that runs alone goes to a subagent; the main session needs a reason", () => {
    assert.equal(overHandoff(p.state, { now: 120_000 }), null, "below 150k: nothing");
    assert.deepEqual(overHandoff(p.state, { now: 210_000 }), { ctx: "210k", limit: "150k" });
    plan("draft", "--parallel", "3");
    p.register("s1");
    p.writeTranscript("s1", [assistant(at(0), "m1", { cr: 200_000 })]);
    let r = plan("start", "T1.1", "--by", "main");
    assert.equal(r.status, 3, r.stdout);
    assert.match(r.stderr, /context is 201k.*T1\.1 goes to a subagent/);
    r = plan("start", "T1.1");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /----- brief T1\.1 \(subagent/);
    r = plan("done", "T1.1", "--summary", "shared schemas exported for the web app");
    assert.equal(r.status, 3, "handed off, but no subagent ran for it");
    r = plan("start", "T1.1", "--by", "main", "--deviation", "a one-line edit", "--force");
    assert.equal(r.status, 0, r.stderr);
    assert.match(read("LOG.md"), /context handoff skipped: T1\.1[^\n]*\n- why: a one-line edit/);
    assert.equal(plan("done", "T1.1", "--summary", "shared schemas exported for the web app").status, 0);
    p.write(".ai/long-run.yml", "limits:\n  handoff_context: none\n");
    assert.equal(overHandoff(p.state, { now: 900_000 }), null, "none: off");
  });

  it("the stop hook names the idle steps of a parallel stage", () => {
    plan("draft", "--parallel", "3");
    fs.writeFileSync(path.join(p.state, "PLAN.md"), read("PLAN.md").replace(/<fill:[^>]*>/g, "detailed"));
    plan("start", "T1.1");
    plan("done", "T1.1", "--summary", "shared schemas exported for the web app");
    plan("start", "T2.1");
    const reason = decide(p.state, {}, p.root);
    assert.match(reason, /Plan: steps 1\/5 \(20%\)/);
    assert.match(reason, /Ready now \(dependencies done, files free — do not wait for the rest of the stage\): start T2\.2 \+ T2\.3 — one subagent each/);
  });

  it("draft asks for each step's context, and the brief tells the subagent to start from it", () => {
    plan("draft", "--parallel", "3");
    assert.match(read("PLAN.md"), /- \[ \] T1\.1[^\n]*\n\s+- context: <fill: files to read first/);
    fs.writeFileSync(path.join(p.state, "PLAN.md"), read("PLAN.md").replace("context: <fill", "context: packages/shared/src/index.ts exports; zod 4 z.uuid() <fill")
      .replace(/<fill:[^>]*>/g, "detailed"));
    const r = plan("brief", "T1.1");
    assert.match(r.stdout, /context: packages\/shared\/src\/index\.ts exports/);
    assert.match(r.stdout, /start from the files and interfaces under `context:` and do not survey the rest of the repo/);
  });

  it("a step starts as soon as its own dependencies are done, not when its stage before ends", () => {
    plan("draft", "--parallel", "3");
    plan("start", "T1.1");
    plan("done", "T1.1", "--summary", "shared schemas exported for the web app");
    plan("start", "T2.1", "T2.2", "T2.3");
    const steps = () => parsePlan(p.state).tasks;
    const of = (c) => steps().find((t) => t.criteria.includes(c)).id;
    plan("done", of("D2"), "--summary", "aircraft page with list and detail");
    assert.deepEqual(progress(p.state).ready.map((t) => t.id), [], "D5 still waits for D3");
    const r = plan("done", of("D3"), "--summary", "auth page with login form");
    // D4 (audit) is still running, but D5 only needs D2 + D3: it goes now
    assert.match(r.stdout, new RegExp(`ready NOW — their dependencies are done, do not wait for the rest of the stage: ${of("D5").replace(".", "\\.")}`));
    assert.match(progressLine(progress(p.state)), new RegExp(`ready now: ${of("D5").replace(".", "\\.")}`));
    assert.equal(plan("start", of("D5")).status, 0);
  });

  it("report lists what every step delivered and the files changed since the gate", () => {
    spawnSync("git", ["init", "-q"], { cwd: p.root });
    spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "base"], { cwd: p.root });
    p.write("packages/shared/src/aircraft.ts", "export const a = 1;\nexport const b = 2;\n");
    plan("draft", "--parallel", "3");
    plan("start", "T1.1");
    plan("done", "T1.1", "--summary", "aircraft schema with registration normalisation");
    assert.match(read("PLAN.md"), /done: .* · files: packages\/shared\/src\/aircraft\.ts/, "files inferred from git and the step's files:");
    const files = changedFiles(p.state);
    assert.ok(files.some((f) => f.path === "packages/shared/src/aircraft.ts" && f.status === "A"));
    assert.ok(!files.some((f) => f.path.startsWith(".longrun/")), "the state folder is not part of the delivery");
    const md = reportMarkdown(p.state);
    assert.match(md, /## What was done/);
    assert.match(md, /✅ T1\.1 .*\| D1 \| main \| .*aircraft schema with registration normalisation/);
    assert.match(md, /⬜ T2\.1/);
    assert.match(md, /`A` packages\/shared\/src\/aircraft\.ts \(\+\d+\/−0\)/);
  });

  it("files an earlier run left uncommitted are not this run's work, unless this run changes them again", () => {
    // all-tests-green started on e2e-flows' uncommitted work: 15 of its 31 "changed files" were e2e-flows'
    spawnSync("git", ["init", "-q"], { cwd: p.root });
    p.write("src/kept.ts", "export const k = 0;\n");
    spawnSync("git", ["add", "src/kept.ts"], { cwd: p.root });
    spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "base"], { cwd: p.root });
    p.write("test/flow-old.spec.ts", "it('old run', () => {});\n");
    p.write("src/kept.ts", "export const k = 1; // earlier run\n");
    p.write("src/again.ts", "export const a = 1;\n");
    p.writeState({ phase: "plan", gate: "approved" });
    assert.equal(spawnSync(process.execPath, [path.join(SCRIPTS, "guard.mjs"), "seal", p.state], { encoding: "utf8" }).status, 0);
    assert.deepEqual(changedFiles(p.state).map((f) => f.path), [], "nothing is this run's yet");
    p.write("src/again.ts", "export const a = 2; // this run\n");
    p.write("src/new.ts", "export const n = 1;\n");
    assert.deepEqual(changedFiles(p.state).map((f) => f.path), ["src/again.ts", "src/new.ts"]);
  });

  it("folds a criterion that only checks another step's work into that step", () => {
    done(DONE + "- [ ] D6 (R5) — prints 6.21 | verify: `node -e 0` | after: D5 | attempts: 0\n");
    plan("draft", "--parallel", "3");
    const t = parsePlan(p.state).tasks.find((x) => x.criteria.includes("D5"));
    assert.deepEqual(t.criteria, ["D5", "D6"]);
    assert.ok(t.details.some((x) => /^check \(D6\)/.test(x)));
    assert.ok(!parsePlan(p.state).tasks.some((x) => x.criteria[0] === "D6"), "no step of its own");
  });
});

describe("plan.mjs without scheduling hints", () => {
  it("refuses to draft an all-serial plan unless --serial says why", () => {
    done("- [ ] D1 — a | verify: `node -e 0` | attempts: 0\n- [ ] D2 — b | verify: `node -e 0` | attempts: 0\n");
    const r = plan("draft");
    assert.equal(r.status, 3);
    assert.match(r.stderr, /none declares files:/);
    assert.ok(!fs.existsSync(path.join(p.state, "PLAN.md")));
    done("- [ ] D1 — a | verify: `node -e 0` | attempts: 0\n- [ ] D2 — b | verify: `node -e 0` | after: D1 | attempts: 0\n");
    assert.equal(plan("draft").status, 3, "after: alone does not allow anything in parallel");
    assert.equal(plan("draft", "--serial", "projeto minúsculo, arquivos compartilhados").status, 3, "size / shared files: declare files: instead");
    assert.equal(plan("draft", "--serial", "no subagent tool in this agent").status, 0);
    assert.match(read("LOG.md"), /plan: serial by choice\n- why: no subagent tool in this agent/);
  });

  it("done records the files touched since the step started when it declares no files:", () => {
    spawnSync("git", ["init", "-q"], { cwd: p.root });
    spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "base"], { cwd: p.root });
    p.write("old.txt", "before\n");
    const past = new Date(Date.now() - 60_000);
    fs.utimesSync(path.join(p.root, "old.txt"), past, past);
    done("- [ ] D1 — a | verify: `node -e 0` | attempts: 0\n- [ ] D2 — b | verify: `node -e 0` | attempts: 0\n");
    plan("draft", "--serial", "no subagent tool here");
    plan("start", "T1.1");
    p.write("src/new.py", "x = 1\n");
    plan("done", "T1.1", "--summary", "new module with the converter");
    assert.match(read("PLAN.md"), /done: .* · files: src\/new\.py\n/);
  });

  it("a step without files: names what changed that no other step claims, or says it only checked", () => {
    spawnSync("git", ["init", "-q"], { cwd: p.root });
    spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "base"], { cwd: p.root });
    done("- [ ] D1 — a | verify: `node -e 0` | files: conv/a.py | attempts: 0\n- [ ] D2 — cli | verify: `node -e 0` | attempts: 0\n");
    plan("draft", "--serial", "no subagent tool here");
    const cliId = parsePlan(p.state).tasks.find((t) => t.criteria.includes("D2")).id;
    p.write("conv/a.py", "x = 1\n");
    p.write("cli.py", "import conv.a\n"); // written before its step started
    plan("start", "T1.1");
    plan("done", "T1.1", "--summary", "converter a with tests");
    assert.equal(plan("start", cliId).status, 0);
    plan("done", cliId, "--summary", "CLI wiring the converter");
    const steps = parsePlan(p.state).tasks;
    const cli = steps.find((t) => t.criteria.includes("D2"));
    assert.match(cli.done, /· files: cli\.py$/, "cli.py, not conv/a.py (claimed by T1.1)");
    spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "add", "-A"], { cwd: p.root });
    spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "work"], { cwd: p.root });
    fs.writeFileSync(path.join(p.state, "PLAN.md"), read("PLAN.md").replace(`- [x] ${cliId}`, `- [~] ${cliId}`));
    plan("done", cli.id, "--summary", "re-checked the CLI output");
    assert.match(parsePlan(p.state).tasks.find((t) => t.id === cli.id).done, /· files: none \(check only\)$/);
  });
});

describe("closing gaps (DONE is refused until the run is really closed)", () => {
  const report = (body) => fs.writeFileSync(path.join(p.state, "REPORT.md"), `# Report\n\n## What was done\n\n${body}\n\n## Criteria\n`);
  it("open or unrecorded steps, placeholders and a report without the delivery", () => {
    plan("draft", "--parallel", "3");
    const gaps = closingGaps(p.state).join("\n");
    assert.match(gaps, /5\/5 step\(s\) not done/);
    assert.match(gaps, /<fill…> placeholders/);
    assert.match(gaps, /no "What was done" section/);
    fs.writeFileSync(path.join(p.state, "PLAN.md"), "# Plan\n\n## Stage 1 — All · sequential\n- [x] T1.1 everything (D1, D2, D3, D4, D5) | by: subagent\n  - how: x\n");
    report("Every step: shared schemas, three pages and the modal, with tests.");
    assert.match(closingGaps(p.state).join("\n"), /marked done without a record of what they delivered: T1\.1/);
    plan("done", "T1.1", "--summary", "shared schemas, three pages and the modal, with tests");
    assert.deepEqual(closingGaps(p.state), []);
  });

  it("an 'independent verifier' or a parallel stage with no subagent in the transcripts", () => {
    fs.writeFileSync(path.join(p.state, "PLAN.md"), "# Plan\n\n## Stage 1 — Pages · parallel\n" +
      "- [x] T1.1 a (D1)\n  - how: x\n  - done: built a\n- [x] T1.2 b (D2)\n  - how: y\n  - done: built b\n");
    report("Built a and b, each with its tests and the files listed below.");
    fs.mkdirSync(path.join(p.state, "verification"), { recursive: true });
    fs.writeFileSync(path.join(p.state, "verification", "rounds.jsonl"), JSON.stringify({ round: 1, by: "verifier", final: "APPROVED" }) + "\n");
    const none = { subagents: [], tokens: 1000 };
    const gaps = closingGaps(p.state, { u: none, provider: "claude" }).join("\n");
    assert.match(gaps, /recorded as an independent verifier but no subagent ran/);
    assert.match(gaps, /parallel stage\(s\) 1 were done without any subagent/);
    assert.deepEqual(closingGaps(p.state, { u: { subagents: [{ id: "a" }], tokens: 1000 }, provider: "claude" }), []);
    assert.deepEqual(closingGaps(p.state, { u: none, provider: "other" }), [], "no subagent tool: not demanded");
  });

  it("criteria DONE.md lets run in parallel, done by the main session, need a real deviation", () => {
    // the plan was relabelled sequential: the check follows DONE.md, not the label
    fs.writeFileSync(path.join(p.state, "PLAN.md"), "# Plan\n\n## Stage 1 — Pages · sequential\n" +
      "- [x] T1.1 a (D2) | by: main\n  - how: x\n  - done: built a · files: a.py\n- [x] T1.2 b (D3) | by: main\n  - how: y\n  - done: built b · files: b.py\n");
    fs.writeFileSync(path.join(p.state, "REPORT.md"), "# Report\n\n## What was done\n\nBuilt a and b, each with its tests and the files listed below.\n");
    assert.match(closingGaps(p.state).join("\n"), /D2, D3 can run in parallel .* but the main session did them \(T1\.1, T1\.2\)/);
    fs.appendFileSync(path.join(p.state, "LOG.md"), "\n## 2026-11-27 10:00 — deviation: stage 1 — T1.1, T1.2 in the main session\n- why: subagent overhead exceeds the work\n");
    const weak = closingGaps(p.state).join("\n");
    assert.match(weak, /can run in parallel/, "a weak reason does not excuse it");
    assert.match(weak, /does not justify skipping subagents: "subagent overhead exceeds the work"/);
    fs.writeFileSync(path.join(p.state, "LOG.md"), "# Log\n\n## 2026-11-27 10:00 — deviation: stage 1 — T1.1, T1.2 in the main session\n- why: this agent has no subagent tool\n");
    assert.deepEqual(closingGaps(p.state), []);
    assert.deepEqual(closingGaps(p.state, { provider: "other" }), [], "agents without subagents are not asked for them");
  });

  it("more steps recorded by: subagent than subagents that really ran", () => {
    fs.writeFileSync(path.join(p.state, "PLAN.md"), "# Plan\n\n## Stage 1 — Pages · parallel\n" +
      "- [x] T1.1 a (D1) | by: subagent\n  - how: x\n  - done: built a · files: a.py\n- [x] T1.2 b (D2) | by: subagent\n  - how: y\n  - done: built b · files: b.py\n");
    fs.writeFileSync(path.join(p.state, "REPORT.md"), "# Report\n\n## What was done\n\nBuilt a and b, each with its tests and the files listed below.\n");
    const one = { subagents: [{ id: "v" }], tokens: 1000 };
    assert.match(closingGaps(p.state, { u: one, provider: "claude" }).join("\n"), /2 step\(s\) are recorded by: subagent but only 1 subagent\(s\) ran/);
    assert.deepEqual(closingGaps(p.state, { u: { subagents: [{ id: "a" }, { id: "b" }], tokens: 1 }, provider: "claude" }), []);
  });
});

describe("starting a parallel stage", () => {
  it("refuses by: main without a deviation, and prints one brief per subagent", () => {
    plan("draft", "--parallel", "3");
    plan("start", "T1.1");
    plan("done", "T1.1", "--summary", "shared schemas exported for the web app");
    let r = plan("start", "T2.1", "--by", "main");
    assert.equal(r.status, 3);
    assert.match(r.stderr, /parallel stage 2 — its steps go to subagents/);
    r = plan("start", "T2.1", "T2.2", "T2.3");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /launch 3 subagent\(s\) NOW, all in this same turn/);
    for (const id of ["T2.1", "T2.2", "T2.3"]) assert.match(r.stdout, new RegExp(`----- brief ${id.replace(".", "\\.")} `));
    assert.match(r.stdout, /Files you may create or change — ONLY these: apps\/web\/src\/features\/aircraft\*/);
    assert.match(r.stdout, /Done criteria it must meet:\n {2}- D2: \(R2\) — aircraft page/);
    assert.match(plan("brief", "T2.2").stdout, /Step T2\.2: auth page/);
  });

  it("a logged deviation lets the main session take a parallel step — not \"it is small\"", () => {
    plan("draft", "--parallel", "3");
    assert.equal(plan("start", "T2.1", "--by", "main", "--deviation", "too small, overhead").status, 3);
    const r = plan("start", "T2.1", "--by", "main", "--deviation", "no subagent tool in this agent");
    assert.equal(r.status, 0, r.stderr);
    assert.match(read("LOG.md"), /deviation: stage 2 — T2\.1 in the main session\n- why: no subagent tool in this agent/);
  });

});

describe("delivery records without git", () => {
  it("done names the step's files and its tests, not the files of a step running alongside", () => {
    p.writeState({ phase: "plan", started: new Date(Date.now() - 60_000) });
    done("- [ ] D1 — temperature | verify: `node -e 0` | files: conv/temperatura.py | attempts: 0\n" +
      "- [ ] D2 — distance | verify: `node -e 0` | files: conv/distancia.py | attempts: 0\n");
    plan("draft", "--parallel", "2");
    plan("start", "T1.1", "T1.2");
    p.write("conv/temperatura.py", "x = 1\n");
    p.write("tests/test_temperatura.py", "y = 1\n");
    p.write("conv/distancia.py", "z = 1\n");
    p.write("tests/test_distancia.py", "w = 1\n");
    plan("done", "T1.1", "--summary", "celsius/fahrenheit converters with validation");
    const line = read("PLAN.md").match(/done: .*temperatura.*$/m)[0];
    assert.match(line, /files: conv\/temperatura\.py, tests\/test_temperatura\.py$/);
    assert.doesNotMatch(line, /distancia/);
  });

  it("a placeholder left outside the steps still holds DONE", () => {
    fs.writeFileSync(path.join(p.state, "PLAN.md"), "# Plan\n\n## Verification strategy\n<fill: how>\n\n## Stage 1 — All · sequential\n- [x] T1.1 a (D1)\n  - how: x\n  - done: built a · files: a.py\n");
    assert.match(closingGaps(p.state).join("\n"), /1 <fill…> placeholder\(s\) \(verification strategy \/ risks\)/);
  });

});

describe("the gate is at the step, not only at DONE", () => {
  it("done refuses a step that was never started", () => {
    plan("draft", "--parallel", "3");
    const r = plan("done", "T1.1", "--summary", "shared schemas for the web app");
    assert.equal(r.status, 3);
    assert.match(r.stderr, /never started/);
  });

  it("a plan relabelled sequential does not let the main session take parallel work", () => {
    plan("draft", "--parallel", "3");
    fs.writeFileSync(path.join(p.state, "PLAN.md"), read("PLAN.md").replace(/· parallel/g, "· sequential").replace(/by: subagent/g, "by: main"));
    let r = plan("start", "T2.1", "--by", "main");
    assert.equal(r.status, 3, "DONE.md says D2 runs alongside D3/D4");
    r = plan("start", "T2.2");
    assert.equal(r.status, 0);
    assert.match(r.stdout, /----- brief T2\.2/, "by: main written in the plan is turned back into a subagent step");
    r = plan("start", "T2.1", "--by", "main", "--deviation", "arquivos minúsculos; subagente custaria mais que o trabalho");
    assert.equal(r.status, 3, "a cost argument is not a valid reason");
    r = plan("start", "T2.1", "--by", "main", "--deviation", "não há ferramenta de subagente neste agente");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(plan("done", "T2.1", "--summary", "aircraft page with table and filters").status, 0);
  });

  it("done refuses parallel work done by the main session without a valid deviation", () => {
    plan("draft", "--parallel", "3");
    // edited by hand to look started by main
    fs.writeFileSync(path.join(p.state, "PLAN.md"), read("PLAN.md").replace("- [ ] T2.2", "- [~] T2.2").replace(/(T2\.2[^\n]*by: )subagent/, "$1main"));
    const r = plan("done", "T2.2", "--summary", "auth page with login form");
    assert.equal(r.status, 3);
    assert.match(r.stderr, /could run in parallel .* without a valid deviation/);
  });
});

describe("plan.mjs start: the post_plan review first", () => {
  it("refuses the first step while a configured post_plan review is pending; done or skip lets it start", () => {
    p.write(".ai/long-run.yml", 'hooks:\n  post_plan: "smart-plan-review"\n');
    plan("draft", "--parallel", "3");
    const no = plan("start", "T1.1");
    assert.equal(no.status, 3);
    assert.match(no.stderr, /post_plan review \(smart-plan-review\) has not run/);
    assert.equal(spawnSync(process.execPath, [path.join(SCRIPTS, "hook.mjs"), "done", "post_plan", p.state, "--evidence", "1 step split, PLAN.md updated"], { encoding: "utf8" }).status, 0);
    assert.equal(plan("start", "T1.1").status, 0);
  });
});

describe("plan.mjs start: limits.max_parallel_agents", () => {
  it("refuses to run more subagent steps at once than configured, naming the ones that fit", () => {
    p.write(".ai/long-run.yml", "limits:\n  max_parallel_agents: 2\n");
    plan("draft", "--parallel", "3");
    plan("start", "T1.1");
    plan("done", "T1.1", "--summary", "shared schemas with tests");
    assert.equal(plan("start", "T2.1").status, 0);
    const no = plan("start", "T2.2", "T2.3");
    assert.equal(no.status, 3);
    assert.match(no.stderr, /1 subagent step\(s\) already running and limits\.max_parallel_agents is 2 — start T2\.2 now/);
    assert.equal(plan("start", "T2.2").status, 0);
  });
});

describe("commands.step_check", () => {
  it("a failing check refuses the step; {files} is replaced by what the step built", () => {
    done("- [ ] D1 — a | verify: `node -e 0` | files: src/** | attempts: 0\n");
    p.write("src/a b.js", "x\n");
    p.write(".ai/long-run.yml", 'commands:\n  step_check: "node -e \'console.log(process.argv[1]); process.exit(1)\' {files}"\n');
    plan("draft", "--serial", "no spawn tool here");
    plan("start", "T1.1", "--by", "main", "--deviation", "no spawn tool in this session");
    const bad = plan("done", "T1.1", "--summary", "built the module a", "--files", "src/a b.js");
    assert.equal(bad.status, 3, bad.stdout + bad.stderr);
    assert.match(bad.stderr, /step_check failed[\s\S]*src\/a b\.js/);
    assert.equal(parsePlan(p.state).tasks[0].status !== "done", true);
    p.write(".ai/long-run.yml", 'commands:\n  step_check: "node -e 0"\n');
    assert.equal(plan("done", "T1.1", "--summary", "built the module a", "--files", "src/a b.js").status, 0);
  });
});
