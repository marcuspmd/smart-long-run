/** The verifier's answer is kept in full and its verdict is applied — not left in the chat. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { collect, describeTool } from "../scripts/activity.mjs";
import * as guard from "../scripts/guard.mjs";
import { parseDone, parseState } from "../scripts/state.mjs";
import { parseVerdict, readRounds, record } from "../scripts/verification.mjs";
import { aModel, aUser, assistant, at, minutes, project } from "./helpers.mjs";

let p;
const DONE = `# Done criteria

## Task-specific
- [x] D1 (R1) — parser | verify: open parser.js | attempts: 0
- [x] D2 (R2) — dashboard reads the API | verify: open Dashboard.tsx | attempts: 1
- [x] D3 (R3) — README | verify: open README.md | attempts: 0

## Independent verification
`;
const REJECTED = `## Verdict per criterion

D1: PASSED — parser.js:10 handles quotes.


D2: FAILED — Dashboard.tsx:8-37 has every KPI hardcoded — no API call.

- **D3**: NOT VERIFIABLE — README.md does not exist yet.

## Request × result
- "quero que use a API" — not met

## Final verdict

REJECTED (D2, D3)
`;

beforeEach(() => {
  p = project();
  p.writeState({ phase: "verification", gate: "approved" });
  fs.writeFileSync(path.join(p.state, "DONE.md"), DONE);
});
afterEach(() => p.cleanup());

describe("parseVerdict", () => {
  it("reads the per-criterion lines in the formats verifiers actually write", () => {
    const v = parseVerdict(REJECTED);
    assert.deepEqual(v.criteria.map((c) => [c.id, c.verdict]), [["D1", "PASSED"], ["D2", "FAILED"], ["D3", "NOT_VERIFIABLE"]]);
    assert.equal(v.final, "REJECTED");
    assert.deepEqual(v.failed, ["D2", "D3"]);
    assert.ok(v.criteria[1].evidence.startsWith("Dashboard.tsx:8-37"));
  });
  it("accepts Portuguese and lets a failed criterion override an APPROVED final verdict", () => {
    const v = parseVerdict("- D1: PASSOU — ok\n- D2: FALHOU — não\n\n## Veredito final\nAPROVADO\n");
    assert.equal(v.final, "REJECTED");
    assert.deepEqual(v.failed, ["D2"]);
    assert.equal(parseVerdict("- D1: PASSED — ok\n").final, "APPROVED");
  });
});

describe("verification.mjs record", () => {
  it("keeps the whole answer and applies it to DONE, STATE and LOG", () => {
    const r = p.run("verification.mjs", ["record", "--model", "opus"], { input: REJECTED });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const saved = fs.readFileSync(path.join(p.state, "verification", "round-1.md"), "utf8");
    assert.ok(saved.includes("Dashboard.tsx:8-37 has every KPI hardcoded") && saved.includes("## Request × result"));

    const crits = Object.fromEntries(parseDone(p.state).map((c) => [c.id, c]));
    assert.equal(crits.D1.status, "passed");
    assert.equal(crits.D2.status, "failed");
    assert.equal(crits.D2.attempts, 2); // a failed round counts
    assert.equal(crits.D3.status, "failed");
    assert.equal(crits.D3.attempts, 0); // not verifiable is not a failed attempt
    const done = fs.readFileSync(path.join(p.state, "DONE.md"), "utf8");
    assert.match(done, /- round 1: .* — verifier \(opus\): REJECTED \(D2, D3\) — verification\/round-1\.md/);
    assert.match(done, /  - D2: FAILED — Dashboard\.tsx/);

    const st = parseState(p.state);
    assert.equal(st.verification_round, "1");
    assert.equal(st.phase, "rework");
    assert.match(fs.readFileSync(path.join(p.state, "LOG.md"), "utf8"), /verification round 1 — REJECTED \(D2, D3\)/);
    assert.deepEqual(readRounds(p.state).map((x) => [x.round, x.final]), [[1, "REJECTED"]]);
  });

  it("an answer without verdict lines is saved, but changes nothing and exits 1", () => {
    const r = p.run("verification.mjs", ["record"], { input: "looks good to me" });
    assert.equal(r.status, 1);
    const files = fs.readdirSync(path.join(p.state, "verification"));
    assert.equal(files.length, 1);
    assert.match(files[0], /^unparsed-/);
    assert.equal(fs.readFileSync(path.join(p.state, "DONE.md"), "utf8"), DONE);
    assert.equal(readRounds(p.state).length, 0);
  });

  it("guard: [x] against the latest round is blocking until a new round approves", () => {
    guard.seal(p.state);
    record(p.state, REJECTED);
    // the agent "fixes" by ticking the boxes again, without a new round
    fs.writeFileSync(path.join(p.state, "DONE.md"), fs.readFileSync(path.join(p.state, "DONE.md"), "utf8").replace(/- \[!\]/g, "- [x]"));
    const ids = guard.check(p.state).violations.filter((v) => v.blocking).map((v) => v.id);
    assert.deepEqual(ids.filter((x) => x.startsWith("rejected")).sort(), ["rejected:D2", "rejected:D3"]);
    assert.equal(guard.ack(p.state, "rejected:D2", "trust me").ok, false);

    record(p.state, "- D1: PASSED — a\n- D2: PASSED — b\n- D3: PASSED — c\n\n## Final verdict\nAPPROVED\n", { by: "verifier" });
    assert.ok(!guard.check(p.state).violations.some((v) => v.kind === "rejected"));
    assert.equal(parseState(p.state).verification_round, "2");
  });
});

describe("activity.mjs", () => {
  it("lists tool calls, text and spawns of the attached sessions, main and subagents", () => {
    const tool = (d, mid, name, input) => ({ ...assistant(d, mid), message: { ...assistant(d, mid).message,
      content: [{ type: "tool_use", id: `t-${mid}`, name, input }] } });
    p.writeTranscript("s1", [
      tool(at(minutes(1)), "m1", "Bash", { command: "npm test", description: "Run the tests" }),
      tool(at(minutes(2)), "m2", "Agent", { description: "independent verifier", prompt: "You are…", model: "opus" }),
    ]);
    p.writeTranscript("s1", [tool(at(minutes(3)), "m3", "Read", { file_path: "/x/DONE.md" })],
      { subagent: "v1", meta: { description: "independent verifier", agentType: "general-purpose" } });
    p.register("s1");
    const r = collect(p.state);
    const main = r.agents.find((a) => a.kind === "main");
    assert.deepEqual(main.events.map((e) => [e.kind, e.name]), [["tool", "Bash"], ["spawn", "Agent"]]);
    assert.equal(main.events[0].detail, "Run the tests — npm test");
    assert.equal(main.events[1].model, "opus");
    const sub = r.agents.find((a) => a.kind === "subagent");
    assert.equal(sub.label, "independent verifier");
    assert.equal(sub.events[0].detail, "/x/DONE.md");
  });

  it("reads Antigravity steps, whose tool args are JSON strings", () => {
    const f = p.writeAntigravity("conv1", [aUser(at(minutes(1)), 0),
      aModel(at(minutes(2)), 1, { extra: { content: "Disparei o verificador", tool_calls: [{ name: "invoke_subagent", args: { Model: '"pro"', Prompt: '"You are an independent verifier"' } }] } })]);
    p.register({ id: "conv1", provider: "antigravity", transcript: f });
    const ev = collect(p.state).agents[0].events;
    assert.deepEqual(ev.map((e) => e.kind), ["user", "say", "spawn"]);
    assert.equal(ev[2].model, "pro");
    assert.equal(ev[2].detail, "You are an independent verifier");
    assert.equal(describeTool("run_command", { CommandLine: '"pnpm test"', toolSummary: '"Run tests"' }), "Run tests — pnpm test");
  });
});

describe("dashboard.mjs", () => {
  it("serves a snapshot of the run (criteria with verdicts, log, rounds) to localhost only", async () => {
    const { serve, snapshot, parseLog } = await import("../scripts/dashboard.mjs");
    record(p.state, REJECTED);
    const s = snapshot(p.state);
    const d2 = s.criteria.find((c) => c.id === "D2");
    assert.deepEqual([d2.status, d2.verifier.verdict, d2.history], ["failed", "FAILED", ["FAILED"]]);
    assert.equal(s.rounds[0].text.includes("Dashboard.tsx:8-37"), true);
    assert.ok(s.log.some((e) => e.title.startsWith("verification round 1")));
    assert.deepEqual(parseLog("# Log\n\n## 2026-11-26 18:35 — run started\nbody\n2026-11-26 18:54 — gate: approved\n").map((e) => e.title), ["run started", "gate: approved"]);

    const server = await new Promise((res) => { const sv = serve(p.root, { port: 0, onListen: () => res(sv) }); });
    const port = server.address().port;
    try {
      const runs = await (await fetch(`http://127.0.0.1:${port}/api/runs`)).json();
      assert.equal(runs.length, 1);
      const run = await (await fetch(`http://127.0.0.1:${port}/api/run?id=${runs[0].id}`)).json();
      assert.equal(run.criteria.length, 3);
      assert.equal((await fetch(`http://127.0.0.1:${port}/api/run?id=..%2F..`)).status, 404);
      const http = await import("node:http");
      const code = await new Promise((res) => http.get({ host: "127.0.0.1", port, path: "/", headers: { host: "evil.example" } }, (r) => { r.resume(); res(r.statusCode); }));
      assert.equal(code, 403);
      assert.match(await (await fetch(`http://127.0.0.1:${port}/`)).text(), /smart-long-run/);
    } finally {
      server.closeAllConnections?.();
      await new Promise((r) => server.close(r));
    }
  });
});

describe("incremental rounds (scope)", () => {
  let q;
  const ago = (s) => new Date(Date.now() - s * 1000);
  const touch = (rel, when = new Date()) => { q.write(rel, "x\n"); fs.utimesSync(path.join(q.root, rel), when, when); };
  beforeEach(async () => {
    const { spawnSync } = await import("node:child_process");
    q = project();
    q.writeState({ phase: "verification" });
    fs.writeFileSync(path.join(q.state, "LOG.md"), "# Log\n");
    fs.writeFileSync(path.join(q.state, "DONE.md"), "# Done criteria\n\n## Task-specific\n" +
      "- [x] D1 — dashboard | verify: `node -e 0` | files: src/dashboard/** | attempts: 0\n" +
      "- [x] D2 — fleet | verify: `node -e 0` | files: src/fleet/** | attempts: 0\n" +
      "- [x] D3 — audit | verify: open it | files: src/audit/** | attempts: 0\n" +
      "- [x] D4 — browser end to end | verify: manual with Chrome | attempts: 0\n" +
      "- [x] D5 — nothing broken | verify: `node -e 0` | attempts: 0\n\n## Independent verification\n");
    for (const d of ["dashboard", "fleet", "audit"]) touch(`src/${d}/a.ts`, ago(3600));
    spawnSync("git", ["init", "-q"], { cwd: q.root });
    spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "base"], { cwd: q.root });
  });
  afterEach(() => q.cleanup());

  const round1 = "- D1: FAILED — wrong total\n- D2: PASSED — ok\n- D3: PASSED — ok\n- D4: PASSED — ok\n- D5: PASSED — ok\n\n## Final verdict\nREJECTED (D1)\n";
  // rounds are stamped by the second: backdate round 1 so the rework that follows is after it
  const backdate = () => {
    const f = path.join(q.state, "verification", "rounds.jsonl");
    fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace(/"at":"[^"]+"/, `"at":"${ago(600).toISOString()}"`));
  };

  it("judges everything in round 1, then only what failed, what the rework touched and the manual end-to-end checks", async () => {
    const { scope, scopeText } = await import("../scripts/verification.mjs");
    assert.equal(scope(q.state).full, true);
    assert.ok(record(q.state, round1).ok);
    backdate();
    touch("src/dashboard/a.ts");
    const s = scope(q.state);
    assert.equal(s.full, false);
    assert.deepEqual(s.judge.map((j) => j.id), ["D1", "D4"], "D1 failed and changed; D4 is a manual end-to-end check");
    assert.deepEqual(s.carry.map((c) => c.id), ["D2", "D3", "D5"]);
    assert.match(scopeText(s).join("\n"), /judges 2 of 5[\s\S]*verify\.mjs <state_dir> D2 D5/, "carried commands are re-run, not reviewed");
    const r = record(q.state, "- D1: PASSED — fixed\n- D4: PASSED — ok\n\n## Final verdict\nAPPROVED\n");
    assert.equal(r.rec.final, "APPROVED");
    assert.deepEqual(Object.keys(r.rec.verdicts).sort(), ["D1", "D2", "D3", "D4", "D5"], "the latest round holds every criterion");
    assert.deepEqual(r.rec.carried, { D2: 1, D3: 1, D5: 1 });
    assert.equal(r.rec.verdicts.D1, "PASSED", "guard.mjs reads the latest round: D1 no longer rejected");
  });

  it("a change outside every criterion's files makes the round full; --full forces one", async () => {
    const { scope } = await import("../scripts/verification.mjs");
    assert.ok(record(q.state, round1).ok);
    backdate();
    assert.equal(scope(q.state, { full: true }).full, true);
    touch("src/shared/router.ts");
    const s = scope(q.state);
    assert.equal(s.full, true);
    assert.match(s.why, /src\/shared\/router\.ts/);
  });

  it("a file outside every glob that a recorded step built is judged with that step's criteria, not as a full round", async () => {
    const { scope } = await import("../scripts/verification.mjs");
    fs.appendFileSync(path.join(q.state, "LOG.md"), "\n## 2026-11-28 09:36 — step done: T6 — wiring\n- what: router\n- by: main\n" +
      "- criteria: D3\n- files: src/shared/router.ts, src/audit/a.ts\n");
    assert.ok(record(q.state, round1).ok);
    backdate();
    touch("src/shared/router.ts");
    const s = scope(q.state);
    assert.equal(s.full, false, s.why);
    assert.deepEqual(s.judge.map((j) => j.id), ["D1", "D3", "D4"]);
    assert.match(s.judge.find((j) => j.id === "D3").why, /src\/shared\/router\.ts/);
  });

  it("early rounds judge delivered criteria during execution, never approve, and shrink the final round", async () => {
    const { scope, readRounds } = await import("../scripts/verification.mjs");
    const { check, seal } = await import("../scripts/guard.mjs");
    q.writeState({ phase: "execution" });
    seal(q.state);
    fs.writeFileSync(path.join(q.state, "PLAN.md"), "# Plan\n\n## Stage 1 — screens · parallel\n" +
      "- [x] T1.1 Dashboard (D1) | files: src/dashboard/** | by: subagent\n  - how: x\n" +
      "- [x] T1.2 Fleet (D2) | files: src/fleet/** | by: subagent\n  - how: x\n" +
      "- [~] T1.3 Audit (D3) | files: src/audit/** | by: subagent\n  - how: x\n" +
      "## Stage 2 — e2e · sequential\n- [ ] T2.1 Browser (D4)\n  - how: x\n");
    const e = scope(q.state, { early: true });
    assert.equal(e.early, true);
    assert.deepEqual(e.judge.map((j) => j.id), ["D1", "D2"], "only what is delivered and has files");
    assert.deepEqual(e.pending, ["D3", "D4", "D5"]);
    const r = record(q.state, "- D1: PASSED — ok\n- D2: FAILED — broken sort\n", { early: true });
    assert.equal(r.rec.final, "REJECTED");
    assert.equal(r.rec.early, true);
    assert.match(fs.readFileSync(path.join(q.state, "STATE.md"), "utf8"), /phase: execution/, "an early round leaves the phase alone");
    assert.match(fs.readFileSync(path.join(q.state, "DONE.md"), "utf8"), /\[!\] D2/);
    // D2 fixed, D3 delivered: the next early round takes D2 and D3, carries D1
    const f = path.join(q.state, "verification", "rounds.jsonl");
    fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace(/"at":"[^"]+"/, `"at":"${ago(600).toISOString()}"`));
    touch("src/fleet/a.ts");
    fs.writeFileSync(path.join(q.state, "PLAN.md"), fs.readFileSync(path.join(q.state, "PLAN.md"), "utf8").replace("[~] T1.3", "[x] T1.3"));
    const e2 = scope(q.state, { early: true });
    assert.deepEqual(e2.judge.map((j) => j.id), ["D2", "D3"]);
    assert.deepEqual(e2.carry.map((c) => c.id), ["D1"]);
    const r2 = record(q.state, "- D2: PASSED — fixed\n- D3: PASSED — ok\n\n## Final verdict\nAPPROVED\n", { early: true });
    assert.equal(r2.rec.final, "PARTIAL", "an early round never approves");
    fs.writeFileSync(f, fs.readFileSync(f, "utf8").trim().split("\n").map((l, i) => i ? l.replace(/"at":"[^"]+"/, `"at":"${new Date(Date.now() + 5000).toISOString()}"`) : l).join("\n") + "\n");
    // every criterion [x], but the last word is an early round: the guard holds DONE
    fs.writeFileSync(path.join(q.state, "DONE.md"), fs.readFileSync(path.join(q.state, "DONE.md"), "utf8").replace(/\[[ !]\] D/g, "[x] D"));
    const unrev = check(q.state).violations.find((v) => v.id === "unreviewed");
    assert.match(unrev?.detail || "", /early one/);
    // the final round judges only what the early rounds left
    const fin = scope(q.state);
    assert.equal(fin.full, false);
    assert.deepEqual(fin.judge.map((j) => j.id), ["D4", "D5"]);
    assert.equal(readRounds(q.state).length, 2);
    // the first regular round is file round-3, but the round budget in STATE.md counts it as 1
    const r3 = record(q.state, "- D4: PASSED — ok\n- D5: PASSED — ok\n\n## Final verdict\nAPPROVED\n");
    assert.equal(r3.round, 3);
    assert.equal(parseState(q.state).verification_round, "1", "early rounds do not count toward max_verification_rounds");
  });

  it("CLI: scope --early marks when the round began; record --early keeps that time and clears the mark", () => {
    q.writeState({ phase: "execution" });
    fs.writeFileSync(path.join(q.state, "PLAN.md"), "# Plan\n\n## Stage 1 — screens · parallel\n- [x] T1.1 Dashboard (D1) | files: src/dashboard/** | by: subagent\n  - how: x\n");
    const sc = q.run("verification.mjs", ["scope", q.state, "--early"]);
    assert.match(sc.stdout, /early round 1 judges 3 delivered criteria[\s\S]*left for the final round[^\n]*D4, D5/);
    const pend = path.join(q.state, "verification", "pending.json");
    const started = JSON.parse(fs.readFileSync(pend, "utf8")).started;
    const ans = path.join(q.root, "ans.md");
    fs.writeFileSync(ans, "- D1: PASSED — ok\n- D2: PASSED — ok\n- D3: PASSED — ok\n");
    const r = q.run("verification.mjs", ["record", q.state, "--early", "--file", ans]);
    assert.equal(r.status, 0, r.stderr);
    const rec = JSON.parse(fs.readFileSync(path.join(q.state, "verification", "rounds.jsonl"), "utf8").trim());
    assert.deepEqual([rec.early, rec.final, rec.started], [true, "PARTIAL", started]);
    assert.ok(!fs.existsSync(pend));
    assert.equal(parseState(q.state).phase, "execution", "an early scope leaves the phase alone");
  });

  it("CLI: a regular scope moves the phase to verification (round 2 is not counted as rework)", () => {
    q.writeState({ phase: "rework" });
    assert.match(q.run("verification.mjs", ["scope", q.state]).stdout, /judges all 5 criteria[\s\S]*do not re-run the suite/);
    assert.equal(parseState(q.state).phase, "verification");
  });

  it("CLI: the final round's scope asks for the post_verification review first, until done or skipped is recorded", () => {
    q.write(".ai/long-run.yml", 'hooks:\n  post_verification: "smart-code-review"\n');
    assert.match(q.run("verification.mjs", ["scope", q.state]).stdout, /run the post_verification review now[\s\S]*smart-code-review[\s\S]*regression test/);
    assert.doesNotMatch(q.run("verification.mjs", ["scope", q.state, "--early"]).stdout, /post_verification/, "early rounds are not held");
    assert.equal(q.run("hook.mjs", ["run", "post_verification", q.state]).status, 0);
    assert.match(q.run("verification.mjs", ["scope", q.state]).stdout, /post_verification review now/, "handing it over is not running it");
    assert.equal(q.run("hook.mjs", ["skip", "post_verification", q.state, "--reason", "no reviewer skill can run in this sandbox"]).status, 0);
    assert.doesNotMatch(q.run("verification.mjs", ["scope", q.state]).stdout, /post_verification review now/);
  });

  it("warns when a criterion in scope is missing from the answer", async () => {
    assert.ok(record(q.state, round1).ok);
    backdate();
    touch("src/fleet/a.ts");
    const r = record(q.state, "- D1: PASSED — fixed\n\n## Final verdict\nAPPROVED\n");
    assert.deepEqual(r.missing, ["D2", "D4"]);
    assert.match(q.read(".longrun/LOG.md"), /not judged although in scope: D2, D4/);
  });
});

describe("verify --lint: weak checks", () => {
  it("flags a repeat the command does not do, a file inspection for a behaviour, and a checker the run writes", async () => {
    const { weakCriterion } = await import("../scripts/verify.mjs");
    const w = (text, command, tracked = () => true) => weakCriterion({ text, command }, p.root, tracked);
    assert.match(w("Suíte e2e passa, repetida uma segunda vez sem flakiness", "npx jest --config jest.e2e.config.js")[0], /runs once/);
    assert.deepEqual(w("e2e passes twice", "npx jest -c e2e && npx jest -c e2e"), []);
    assert.match(w("known-failures vazio e check-e2e-baseline reprova qualquer falha",
      "node -e \"process.exit(require('./k.json').suites.length?1:0)\"")[0], /inspects a file .* behaviour \("reprova"\)/);
    assert.deepEqual(w("coverage-summary.json exists", "test -f coverage/combined/coverage-summary.json"), []);
    assert.match(w("Suíte sem regressão", "node tools/check-e2e-baseline.js", () => false)[0], /tools\/check-e2e-baseline\.js, a checker this run writes/);
    assert.deepEqual(w("Suíte sem regressão", "node tools/check-e2e-baseline.js"), [], "a checker already in git");
    assert.deepEqual(w("flow passes", "npx jest test/e2e/flow-x.e2e-spec.ts", () => false), [], "a new test file run by the project's runner is the work itself");
  });
});

describe("verify --lint", () => {
  it("flags a command a backtick cuts short or with unbalanced quotes; leaves good and manual ones alone", async () => {
    const { verifyLint } = await import("../scripts/state.mjs");
    const d20 = "`grep -q \"MECHANIC\" spec.md && grep -q \"GET /flight-logs\\|\\`/flight-logs\\`\" spec.md` exits 0";
    assert.match(verifyLint(d20), /backtick/);
    assert.match(verifyLint("`grep -q \"a b spec.md` exits 0"), /quotes/);
    assert.equal(verifyLint("`pnpm --filter @x/web exec vitest run src/a` exits 0"), null);
    assert.equal(verifyLint("`! grep -rn \"PP|PR\" src | grep -q .` exits 0"), null);
    assert.equal(verifyLint("`test -f a.ts && pnpm test:e2e`, then open the report"), null);
    assert.equal(verifyLint("open README.md and check it explains `pnpm dev`"), null);
  });
});

describe("round budget lines", () => {
  it("early rounds never count toward max_rounds, and a criterion failing round after round is flagged", async () => {
    const { budgetLines } = await import("../scripts/verification.mjs");
    const { project } = await import("./helpers.mjs");
    const q = project();
    try {
      q.writeState({ phase: "execution" });
      const dir = path.join(q.state, "verification");
      fs.mkdirSync(dir, { recursive: true });
      const rounds = [1, 2, 3, 4].map((n) => ({ round: n, early: true, final: "REJECTED", failed: n > 1 ? ["D26"] : ["D1"] }));
      fs.writeFileSync(path.join(dir, "rounds.jsonl"), rounds.map((r) => JSON.stringify(r)).join("\n") + "\n");
      const out = budgetLines(q.state, rounds[3]).join("\n");
      assert.match(out, /early rounds never count toward max_rounds — regular rounds used 0\/\d+ \(4 early so far\)/);
      assert.match(out, /D26 failed in 3 rounds \(2, 3, 4\)/);
      assert.ok(!/round limit reached/.test(out));
      const last = { round: 5, final: "REJECTED", failed: ["D1"] };
      fs.appendFileSync(path.join(dir, "rounds.jsonl"), JSON.stringify(last) + "\n");
      assert.match(budgetLines(q.state, last).join("\n"), /regular round 1\/\d+ \(\+4 early, not counted\)/);
    } finally {
      q.cleanup();
    }
  });
});

describe("parseVerdict: ranges and lists", () => {
  it("expands D1..D11, D13 a D15 and D2, D5 e D7 (all-tests-green round 1 read as 1 criterion judged)", () => {
    const r = parseVerdict("- D1..D3: PASSED\n- D4: FAILED — tools fora do combinado\n- D5 a D6: PASSOU\n- D7, D9 e D8: PASSED — ok\n- D10–D11: PASSED\n");
    assert.deepEqual(r.criteria.map((c) => `${c.id}:${c.verdict}`),
      ["D1:PASSED", "D2:PASSED", "D3:PASSED", "D4:FAILED", "D5:PASSED", "D6:PASSED", "D7:PASSED", "D8:PASSED", "D9:PASSED", "D10:PASSED", "D11:PASSED"]);
    assert.equal(r.final, "REJECTED");
    assert.equal(parseVerdict("- D3 — PASSED — a D5 check\n").criteria.length, 1);
  });
  it("a regular round that leaves criteria in scope unjudged is INCOMPLETE, not APPROVED", () => {
    const r = record(p.state, "- D1: PASSED — parser.js:10\n- D2: PASSED — Dashboard.tsx:8\n\n## Final verdict\nAPPROVED\n");
    assert.deepEqual(r.missing, ["D3"]);
    assert.equal(r.rec.final, "INCOMPLETE");
    assert.equal(parseState(p.state).phase, "rework");
  });
});

describe("verify.mjs while a verification round is open", () => {
  it("holds the commands that took ≥ 60 s; the verifier (--verifier) and --force run them; early rounds hold nothing", () => {
    fs.writeFileSync(path.join(p.state, "DONE.md"), "# Done criteria\n\n## Task-specific\n" +
      "- [ ] D1 — suite | verify: `node -e 0` exits 0 | attempts: 0\n- [ ] D2 — lint | verify: `node -e 0` exits 0 | attempts: 0\n");
    fs.writeFileSync(path.join(p.state, "evidence.jsonl"), JSON.stringify({ id: "D1", cmd: "node -e 0", exit: 0, duration_s: 380 }) + "\n" +
      JSON.stringify({ id: "D2", cmd: "node -e 0", exit: 0, duration_s: 14 }) + "\n");
    const pend = path.join(p.state, "verification", "pending.json");
    fs.mkdirSync(path.dirname(pend), { recursive: true });
    fs.writeFileSync(pend, JSON.stringify({ started: new Date().toISOString(), early: false }));
    const held = p.run("verify.mjs", [p.state]);
    assert.equal(held.status, 3);
    assert.match(held.stderr, /verification round is open .* not re-running D1 \(/);
    assert.equal(p.run("verify.mjs", [p.state, "D2"]).status, 0, "the light ones still run");
    assert.equal(p.run("verify.mjs", [p.state, "--verifier"]).status, 0);
    assert.equal(p.run("verify.mjs", [p.state, "--force"]).status, 0);
    fs.writeFileSync(pend, JSON.stringify({ started: new Date().toISOString(), early: true }));
    assert.equal(p.run("verify.mjs", [p.state]).status, 0);
    fs.writeFileSync(pend, JSON.stringify({ started: new Date(Date.now() - 4 * 3600_000).toISOString(), early: false }));
    assert.equal(p.run("verify.mjs", [p.state]).status, 0, "an abandoned round holds nothing");
  });
});
