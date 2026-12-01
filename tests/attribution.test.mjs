/**
 * Who really did the work: steps recorded `by: subagent` and verification rounds recorded by an independent
 * verifier are matched against the subagents in the run's own transcripts (every agent: Claude Code, Antigravity,
 * Codex, Gemini CLI); a self-check is refused where a verifier can be started; repeated start/done are no-ops;
 * the contract is sealed only after the gate.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import * as guard from "../scripts/guard.mjs";
import { attribute, canSpawn, closingGaps } from "../scripts/plan.mjs";
import { measure } from "../scripts/usage.mjs";
import { admit } from "../scripts/verification.mjs";
import { SCRIPTS, T0, aModel, aUser, assistant, at, cMeta, cTokens, cTurn, cUser, minutes, project, user } from "./helpers.mjs";

let p;
const done = (text) => fs.writeFileSync(path.join(p.state, "DONE.md"), `# Done criteria\n\n## Task-specific\n${text}`);
const run = (script, ...args) => spawnSync(process.execPath, [path.join(SCRIPTS, script), ...args], { encoding: "utf8" });
const plan = (...args) => run("plan.mjs", p.state, ...args);
const read = (n) => fs.readFileSync(path.join(p.state, n), "utf8");
const count = (text, re) => (text.match(re) || []).length;
/** `plan.mjs start` stamps the real clock; the fixtures live at T0 */
const startedAt = (ids, ms) => {
  const f = path.join(p.state, ".plan-starts.json");
  const cur = JSON.parse(fs.readFileSync(f, "utf8"));
  for (const id of ids) cur[id] = T0.getTime() + ms;
  fs.writeFileSync(f, JSON.stringify(cur));
};
const answer = (ids) => {
  const f = path.join(p.tmp, "answer.md");
  fs.writeFileSync(f, ids.map((id) => `- ${id}: PASSED — ran it`).join("\n") + "\n\n## Final verdict\nAPPROVED\n");
  return f;
};

const DONE = [
  "- [ ] D1 (R1) — shared schemas | verify: `node -e 0` | files: packages/shared/** | attempts: 0",
  "- [ ] D2 (R2) — aircraft page | verify: `node -e 0` | after: D1 | files: apps/web/src/features/aircraft* | attempts: 0",
  "- [ ] D3 (R3) — auth page | verify: `node -e 0` | after: D1 | files: apps/web/src/features/auth* | attempts: 0",
  "- [ ] D4 (R4) — audit page | verify: `node -e 0` | after: D1 | files: apps/web/src/features/audit/** | attempts: 0",
  "",
].join("\n");

/** A Claude Code main session plus one subagent per [name, description, startMinute]. */
function claude(subs) {
  p.writeTranscript("s1", [user(at(minutes(0))), assistant(at(minutes(1)), "m0")]);
  subs.forEach(([name, description, m], i) =>
    p.writeTranscript("s1", [user(at(minutes(m))), assistant(at(minutes(m + 1)), `m${i + 1}`)], { subagent: name, meta: { agentType: "general-purpose", description } }));
  p.register("s1");
}

beforeEach(() => {
  p = project();
  p.writeState({ phase: "plan" });
  fs.writeFileSync(path.join(p.state, "LOG.md"), "# Log\n");
  done(DONE);
});
afterEach(() => p.cleanup());

describe("matching subagents to what claims one", () => {
  const u = (runs) => ({ source: "transcripts", tokens: 1, subagents: runs });
  const ms = (m) => T0.getTime() + minutes(m);
  it("a step takes the subagent that names it, else the earliest free one after it started; never a verifier", () => {
    plan("draft", "--parallel", "3");
    const steps = { "T2.1": ms(10), "T2.2": ms(10), "T2.3": ms(10) };
    const tasks = (by) => ({ tasks: ["T2.1", "T2.2", "T2.3"].map((id) => ({ id, by, status: "active", criteria: [], files: [] })), stages: [] });
    const runs = [
      { id: "x", description: "explore the repo", start: ms(2) }, // before the steps started: not theirs
      { id: "v", description: "verifier — early round", start: ms(11) },
      { id: "b", description: "T2.2 auth page", start: ms(12) },
      { id: "a", description: "aircraft", start: ms(13) },
    ];
    const who = attribute(p.state, u(runs), { plan: tasks("subagent"), rounds: [], startsAt: steps });
    assert.equal(who.steps.get("T2.2").id, "b", "named in its description");
    assert.equal(who.steps.get("T2.1").id, "a", "the earliest free one that is not a verifier");
    assert.equal(who.steps.get("T2.3"), null, "each subagent counts once");
    const r = attribute(p.state, u(runs), { plan: tasks("subagent"), rounds: [{ round: 1, by: "verifier", at: new Date(ms(20)).toISOString() }], startsAt: steps });
    assert.equal(r.rounds.get(1).id, "v");
  });

  it("a regular round opened without scope starts after the last step: an explorer from the planning is not its verifier", () => {
    const who = attribute(p.state, u([{ id: "x", description: "explore", start: ms(1) }]),
      { plan: { tasks: [], stages: [] }, rounds: [{ round: 1, by: "verifier", at: new Date(ms(30)).toISOString() }], startsAt: { "T1.1": ms(5) } });
    assert.equal(who.rounds.get(1), null);
  });

  it("an agent can spawn when it has the tool, or when the run already shows a subagent (Gemini CLI, others)", () => {
    for (const prov of ["claude", "antigravity", "codex"]) assert.equal(canSpawn(prov, null), true, prov);
    assert.equal(canSpawn("gemini", u([])), false);
    assert.equal(canSpawn("gemini", u([{ id: "g" }])), true);
    assert.equal(canSpawn(null, null), false);
  });
});

describe("plan.mjs start / done", () => {
  it("a repeated start or done is a no-op: one entry each in LOG.md; --force replaces the record", () => {
    plan("draft", "--parallel", "3");
    plan("start", "T1.1");
    assert.match(plan("start", "T1.1").stdout, /T1\.1 is already started/);
    assert.equal(count(read("LOG.md"), /step started: T1\.1/g), 1);
    assert.equal(plan("done", "T1.1", "--summary", "shared schemas with tests").status, 0);
    const again = plan("done", "T1.1", "--summary", "shared schemas with tests");
    assert.equal(again.status, 0);
    assert.match(again.stdout, /T1\.1 is already done .* nothing recorded again/);
    assert.equal(count(read("LOG.md"), /step done: T1\.1/g), 1);
    plan("done", "T1.1", "--force", "--summary", "shared schemas, now with the date helper");
    assert.equal(count(read("LOG.md"), /step done: T1\.1/g), 2);
    assert.match(read("PLAN.md"), /done: .*now with the date helper/);
  });

  it("by: subagent is confirmed from the transcripts; a parallel step with no subagent behind it is refused", () => {
    plan("draft", "--parallel", "3");
    plan("start", "T1.1");
    plan("done", "T1.1", "--summary", "shared schemas with tests");
    plan("start", "T2.1", "T2.2", "T2.3");
    startedAt(["T2.1", "T2.2", "T2.3"], minutes(10));
    claude([["a1", "T2.1 aircraft page", 11], ["a2", "auth page", 12]]);
    const ok = plan("done", "T2.1", "--summary", "aircraft page with its table and tests");
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(read("LOG.md"), /- by: subagent · confirmed: claude a1 — T2\.1 aircraft page/);
    assert.equal(plan("done", "T2.2", "--summary", "auth page with its form and tests").status, 0, "the other subagent");
    const no = plan("done", "T2.3", "--summary", "audit page with its timeline and tests");
    assert.equal(no.status, 3);
    assert.match(no.stderr, /T2\.3 is recorded by: subagent, but no subagent ran for it .* 2 subagent transcript\(s\) read/);
    assert.match(read("PLAN.md"), /\[~\] T2\.3/, "left open");
  });

  it("Antigravity: the subagent conversations listed by the parent confirm the steps", () => {
    plan("draft", "--parallel", "3");
    plan("start", "T1.1");
    plan("done", "T1.1", "--summary", "shared schemas with tests");
    plan("start", "T2.1", "T2.2");
    startedAt(["T2.1", "T2.2"], minutes(10));
    const parent = "11111111-2222-3333-4444-555555555555";
    const f = p.writeAntigravity(parent, [aUser(at(minutes(0)), 0), aModel(at(minutes(1)), 1)]);
    const subs = path.join(path.dirname(path.dirname(f)), "subagents");
    fs.mkdirSync(subs, { recursive: true });
    for (const [id, role, m] of [["aaaaaaaa-0000-0000-0000-000000000001", "T2.1 aircraft", 11], ["aaaaaaaa-0000-0000-0000-000000000002", "T2.2 auth", 11]]) {
      fs.writeFileSync(path.join(subs, `${id}.json`), JSON.stringify({ conversationId: id, subagentDescriptor: { typeName: "self", role } }));
      p.writeAntigravity(id, [aUser(at(minutes(m)), 0), aModel(at(minutes(m + 1)), 1)]);
    }
    p.register({ id: parent, provider: "antigravity" });
    assert.equal(plan("done", "T2.1", "--summary", "aircraft page with its table and tests").status, 0);
    assert.equal(plan("done", "T2.2", "--summary", "auth page with its form and tests").status, 0);
    assert.equal(count(read("LOG.md"), /by: subagent · confirmed: antigravity/g), 2);
  });

  it("without transcripts to read it stays by: subagent, marked unconfirmed", () => {
    plan("draft", "--parallel", "3");
    plan("start", "T1.1");
    plan("done", "T1.1", "--summary", "shared schemas with tests");
    plan("start", "T2.1");
    assert.equal(plan("done", "T2.1", "--summary", "aircraft page with its table and tests").status, 0);
    assert.match(read("LOG.md"), /- by: subagent \(unconfirmed: no transcript/);
  });
});

describe("verification.mjs record: who judged the round", () => {
  beforeEach(() => p.writeState({ phase: "verification", gate: "approved" }));

  it("a self-check is refused where a verifier can be started, unless a valid deviation says why", () => {
    claude([]);
    const no = run("verification.mjs", "record", p.state, "--file", answer(["D1", "D2", "D3", "D4"]), "--by", "self-check");
    assert.equal(no.status, 3);
    assert.match(no.stderr, /this agent can start subagents \(claude\): the round needs the independent verifier/);
    const weak = run("verification.mjs", "record", p.state, "--file", answer(["D1", "D2", "D3", "D4"]), "--by", "self-check", "--deviation", "it is faster");
    assert.equal(weak.status, 3);
    assert.match(weak.stderr, /"it is faster" is not a reason/);
    const ok = run("verification.mjs", "record", p.state, "--file", answer(["D1", "D2", "D3", "D4"]), "--by", "self-check",
      "--deviation", "spawning denied by the user's permission settings");
    assert.equal(ok.status, 0, ok.stderr);
    const rec = JSON.parse(read("verification/rounds.jsonl").trim());
    assert.equal(rec.deviation, "spawning denied by the user's permission settings");
    assert.match(read("LOG.md"), /deviation: verification round 1 by self-check\n- why: spawning denied/);
  });

  it("every agent with a spawn tool is held to it (Codex, Antigravity); one without stays free to self-check", () => {
    for (const provider of ["codex", "antigravity"]) {
      p.register({ id: "x1", provider });
      assert.equal(admit(p.state, { by: "self-check" }, { u: null }).ok, false, provider);
    }
    p.register({ id: "g1", provider: "gemini" });
    assert.equal(admit(p.state, { by: "self-check" }, { u: { source: "transcripts", tokens: 1, subagents: [] } }).ok, true, "Gemini CLI without subagents");
    assert.equal(admit(p.state, { by: "self-check" }, { u: { source: "transcripts", tokens: 1, subagents: [{ id: "g" }] } }).ok, false, "…but one ran here");
    fs.rmSync(path.join(p.state, "usage.json"));
    assert.equal(admit(p.state, { by: "self-check" }, { u: null, environ: {} }).ok, true, "no known agent");
    assert.equal(admit(p.state, { by: "self-check" }, { u: null, environ: { CODEX_THREAD_ID: "t1" } }).ok, false, "detected from the shell");
  });

  it("verification.independent_verifier: false lets the main session judge its own work", () => {
    fs.mkdirSync(path.join(p.root, ".ai"), { recursive: true });
    fs.writeFileSync(path.join(p.root, ".ai", "long-run.yml"), "verification:\n  independent_verifier: false\n");
    p.register({ id: "x1", provider: "claude" });
    assert.equal(admit(p.state, { by: "self-check" }, { u: null }).ok, true);
  });

  it("an independent verifier must be a subagent that ran for the round (Claude Code, Codex)", () => {
    claude([]);
    const no = run("verification.mjs", "record", p.state, "--file", answer(["D1", "D2", "D3", "D4"]));
    assert.equal(no.status, 3);
    assert.match(no.stderr, /no subagent ran for round 1 in this run's sessions/);
    p.writeTranscript("s1", [user(at(minutes(20))), assistant(at(minutes(21)), "v1", { model: "claude-opus-5-5" })], { subagent: "ver", meta: { agentType: "general-purpose", description: "independent verifier" } });
    const ok = run("verification.mjs", "record", p.state, "--file", answer(["D1", "D2", "D3", "D4"]));
    assert.equal(ok.status, 0, ok.stderr);
    const rec = JSON.parse(read("verification/rounds.jsonl").trim());
    assert.deepEqual(rec.subagent, { provider: "claude", id: "ver", description: "independent verifier" });
    assert.equal(rec.model, "claude-opus-5-5", "recorded without --model: the verifier's own model");

    // Codex: the verifier is a thread spawned by the run's thread (a fresh run: round 1 above was stamped with the real clock)
    fs.rmSync(path.join(p.state, "verification"), { recursive: true });
    const main = "019a0000-0000-7000-8000-000000000001";
    p.writeCodex(main, [cMeta(main), cTurn(at(minutes(0))), cUser(at(minutes(0))), cTokens(at(minutes(1)), { input: 100, output: 10 })]);
    p.register({ id: main, provider: "codex" });
    assert.equal(admit(p.state, { by: "verifier" }).ok, false, "no spawned thread yet");
    const sub = "019a0000-0000-7000-8000-000000000002";
    p.writeCodex(sub, [cMeta(sub, { parent: main }), cTurn(at(minutes(30))), cUser(at(minutes(30))), cTokens(at(minutes(31)), { input: 50, output: 5 })],
      { stamp: "2026-11-15T12-30-00" });
    const r = admit(p.state, { by: "verifier" });
    assert.equal(r.ok, true, r.error);
    assert.equal(r.subagent.provider, "codex");
  });
});

describe("closing gaps: who judged the closing round", () => {
  const rounds = (...rs) => {
    fs.mkdirSync(path.join(p.state, "verification"), { recursive: true });
    fs.writeFileSync(path.join(p.state, "verification", "rounds.jsonl"), rs.map((r) => JSON.stringify(r)).join("\n") + "\n");
  };
  const gaps = (provider, u = null) => closingGaps(p.state, { u, provider }).join("\n");
  it("a self-check closing round where subagents can be started holds DONE; a deviation or an agent without them does not", () => {
    rounds({ round: 1, by: "self-check", final: "APPROVED", at: T0.toISOString() });
    assert.match(gaps("antigravity"), /verification round 1 is a self-check, but this agent can start subagents/);
    assert.match(gaps("claude"), /is a self-check/);
    assert.doesNotMatch(gaps("other"), /is a self-check/);
    assert.match(gaps("gemini", { source: "transcripts", tokens: 1, subagents: [{ id: "g", start: T0.getTime() }] }), /is a self-check/, "Gemini CLI once it spawned");
    rounds({ round: 1, by: "self-check", final: "APPROVED", at: T0.toISOString(), deviation: "no subagent tool in this session" });
    assert.doesNotMatch(gaps("claude"), /is a self-check/);
    rounds({ round: 1, by: "self-check", final: "REJECTED", at: T0.toISOString() }, { round: 2, by: "verifier", final: "APPROVED", at: T0.toISOString() });
    assert.doesNotMatch(gaps("claude"), /is a self-check/, "only the closing round counts");
  });
});

describe("usage: subagents with when they ran", () => {
  it("each subagent carries its start and end; one whose transcript has no token fields still counts", () => {
    p.writeState();
    claude([["a1", "T2.1 page", 5]]);
    p.writeTranscript("s1", [user(at(minutes(8))), { type: "assistant", timestamp: at(minutes(9)).toISOString(), message: { role: "assistant" } }],
      { subagent: "quiet", meta: { description: "no usage fields" } });
    const r = measure(p.state);
    const a1 = r.subagents.find((s) => s.id === "a1");
    assert.equal(a1.start, at(minutes(5)).getTime());
    assert.equal(a1.end, at(minutes(6)).getTime());
    assert.equal(a1.provider, "claude");
    assert.ok(r.subagents.some((s) => s.id === "quiet"), "ran, even without tokens");
  });
});

describe("guard: the seal follows the gate", () => {
  it("a manual seal before the gate is refused; a lock sealed early gets the gate once it closes", () => {
    p.writeState({ gate: "pending" });
    const no = run("guard.mjs", "seal", p.state);
    assert.equal(no.status, 3);
    assert.match(no.stderr, /gate: pending — the contract is sealed once the user approves it/);
    guard.seal(p.state); // a lock written while the gate was pending (older versions allowed it)
    assert.equal(guard.readLock(p.state).gate, "pending");
    p.writeState({ gate: "approved" });
    assert.equal(guard.autoSeal(p.state), false, "not sealed again");
    const lock = guard.readLock(p.state);
    assert.equal(lock.gate, "approved");
    assert.equal(lock.gate_was, "pending");
    assert.ok(lock.gate_at);
    assert.equal(run("guard.mjs", "seal", p.state).status, 0, "already sealed: the usual message");
  });
});

describe("verification.mjs record: the verifier's own words", () => {
  // e2e-flows / all-tests-green: the main session wrote the round file itself with a loop
  // ("D{i}: PASSED — rodada 2 (opus), ver …/round-2.md") and the verifier's evidence per criterion was lost
  const VERIFIER = "## Veredito por critério\n- D1: PASSED — `node -e 0` exit 0; packages/shared/index.ts:12 exporta o schema\n" +
    "- D2: PASSED — apps/web/src/features/aircraft.tsx:40 lista as aeronaves\n- D3: FAILED — auth.tsx:8 não valida a senha\n" +
    "- D4: PASSED — audit ok\n\n## Final verdict\nREJECTED (D3)\n";
  const verifier = (text) => {
    claude([]);
    const said = assistant(at(minutes(21)), "v1", { model: "claude-opus-5-5" });
    said.message.content = [{ type: "text", text }];
    said.message.stop_reason = "end_turn";
    p.writeTranscript("s1", [user(at(minutes(20))), said], { subagent: "ver", meta: { agentType: "general-purpose", description: "independent verifier" } });
  };
  beforeEach(() => p.writeState({ phase: "verification", gate: "approved" }));

  it("reads the round from the verifier's transcript, verbatim, without --file", () => {
    verifier(VERIFIER);
    const r = run("verification.mjs", "record", p.state);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /round 1: REJECTED \(D3\)[\s\S]*read from the verifier's own transcript/);
    assert.match(read("verification/round-1.md"), /packages\/shared\/index\.ts:12 exporta o schema/);
    assert.equal(JSON.parse(read("verification/rounds.jsonl").trim()).source, "transcript");
  });

  it("refuses an answer that disagrees with the verifier's, and keeps the verifier's when they agree", () => {
    verifier(VERIFIER);
    const f = path.join(p.tmp, "mine.md");
    fs.writeFileSync(f, ["D1", "D2", "D3", "D4"].map((id) => `- ${id}: PASSED — ok`).join("\n") + "\n\n## Final verdict\nAPPROVED\n");
    const no = run("verification.mjs", "record", p.state, "--file", f);
    assert.equal(no.status, 3);
    assert.match(no.stderr, /differs from the verifier's own .*D3 \(verifier: FAILED, yours: PASSED\)/);
    assert.ok(!fs.existsSync(path.join(p.state, "verification", "rounds.jsonl")));
    fs.writeFileSync(f, "- D1: PASSED — ok\n- D2: PASSED — ok\n- D3: FAILED — senha\n- D4: PASSED — ok\n");
    assert.equal(run("verification.mjs", "record", p.state, "--file", f).status, 0);
    assert.match(read("verification/round-1.md"), /auth\.tsx:8 não valida a senha/, "the verifier's text, not the paste");
  });

  it("without a readable answer in the transcript, a pasted summary is refused", () => {
    claude([]);
    p.writeTranscript("s1", [user(at(minutes(20))), assistant(at(minutes(21)), "v1")], { subagent: "ver", meta: { description: "independent verifier" } });
    const f = path.join(p.tmp, "loop.md");
    fs.writeFileSync(f, ["D1", "D2", "D3", "D4"].map((id) => `- ${id}: PASSED — rodada 1 (opus), ver .longrun/x/verification/round-1.md`).join("\n") + "\n");
    const loop = run("verification.mjs", "record", p.state, "--file", f);
    assert.equal(loop.status, 3);
    assert.match(loop.stderr, /reads like a summary/);
    fs.writeFileSync(f, "- D1..D4: PASSED\n");
    assert.match(run("verification.mjs", "record", p.state, "--file", f).stderr, /share one line/);
    fs.writeFileSync(f, ["D1", "D2", "D3", "D4"].map((id) => `- ${id}: PASSED — verify.mjs + verificador independente (APPROVED)`).join("\n") + "\n");
    assert.match(run("verification.mjs", "record", p.state, "--file", f).stderr, /4 criteria have the same evidence/);
  });
});
