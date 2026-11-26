/** Token and time accounting per agent: the same metric from four different transcript formats. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import * as antigravity from "../scripts/providers/antigravity.mjs";
import * as claude from "../scripts/providers/claude.mjs";
import * as codex from "../scripts/providers/codex.mjs";
import * as gemini from "../scripts/providers/gemini.mjs";
import * as usage from "../scripts/usage.mjs";
import { aModel, aTool, aUser, assistant, at, cItem, cMeta, cTokens, cTurn, cUser, gHeader, gModel, gUser, minutes, project, user } from "./helpers.mjs";

let p;
beforeEach(() => {
  p = project();
  p.writeState();
});
afterEach(() => p.cleanup());

describe("Gemini CLI", () => {
  const sid = "cd82db55-1111-4222-8333-444444444444";

  it("input includes the cached part: only the rest counts; thoughts are output", () => {
    // promptTokenCount 1000 of which 400 cached, 20 tool-use prompt, 50 candidates, 30 thoughts (total 1100)
    p.writeGemini(sid, [gHeader(sid), gUser(at(minutes(1)), "u1"), gModel(at(minutes(2)), "m1")]);
    p.register({ id: sid, provider: "gemini" });
    const r = usage.measure(p.state);
    assert.equal(r.source, "transcripts");
    assert.deepEqual(r.providers, ["gemini"]);
    const m = r.by_model["gemini-3.8-flash"];
    assert.deepEqual([m.input, m.output, m.cache_read, m.cache_write], [620, 80, 400, 0]);
    assert.equal(r.tokens, 700); // (1000 − 400 + 20) + (50 + 30)
    assert.equal(r.cache_read, 400);
    assert.equal(Math.round(r.active_s), 60);
  });

  it("JSONL: the last line with an id wins; $set, $patch and $rewindTo are not messages", () => {
    p.writeGemini(sid, [
      gHeader(sid),
      gUser(at(minutes(1)), "u1"),
      { id: "m1", timestamp: at(minutes(2)).toISOString(), type: "gemini", content: "partial" }, // written first without tokens
      gModel(at(minutes(2)), "m1", { input: 100, cached: 0, output: 10, thoughts: 0, tool: 0 }), // then again with them
      { $set: { lastUpdated: at(minutes(3)).toISOString(), summary: "s" } },
      { $patch: { id: "m1", content: "edited" } },
      gModel(at(minutes(4)), "m2", { input: 200, cached: 0, output: 20, thoughts: 0, tool: 0 }),
      { $rewindTo: "m2" }, // rewound in the conversation — the tokens were spent all the same
      "not an object",
    ]);
    p.register({ id: sid, provider: "gemini" });
    const r = usage.measure(p.state);
    assert.equal(r.tokens, 110 + 220);
    assert.equal(r.scans[0].model_calls, 2);
    assert.equal(r.scans[0].skipped, 0);
  });

  it("legacy single-JSON sessions", () => {
    p.writeGemini(sid, [gHeader(sid), gUser(at(minutes(1)), "u1"), gModel(at(minutes(2)), "m1")], { legacy: true });
    p.register({ id: sid, provider: "gemini" });
    assert.equal(usage.measure(p.state).tokens, 700);
  });

  it("a resumed session gets a second file: every message counts once", () => {
    const first = [gUser(at(minutes(1)), "u1"), gModel(at(minutes(2)), "m1")];
    p.writeGemini(sid, [gHeader(sid), ...first], { stamp: "2026-11-15T12-00" });
    p.writeGemini(sid, [gHeader(sid), ...first, gUser(at(minutes(30)), "u2"), gModel(at(minutes(31)), "m2")], { stamp: "2026-11-15T12-30" });
    p.writeGemini("cd82db55-9999-4999-8999-999999999999", [gHeader("cd82db55-9999-4999-8999-999999999999"),
      gModel(at(minutes(3)), "x", { output: 9999 })], { stamp: "2026-11-15T12-05" }); // same 8-char prefix, another session
    p.register({ id: sid, provider: "gemini" });
    const r = usage.measure(p.state);
    assert.equal(r.scans.length, 2);
    assert.equal(r.tokens, 1400);
  });

  it("subagents live in chats/<parent session id>/", () => {
    const main = p.writeGemini(sid, [gHeader(sid), gUser(at(minutes(1)), "u1"), gModel(at(minutes(2)), "m1")]);
    p.writeGemini("sub-1", [gHeader("sub-1", { kind: "subagent", summary: "map the module" }),
      gUser(at(minutes(2)), "u1"), gModel(at(minutes(5)), "m1", { model: "gemini-3.8-flash-lite", input: 300, cached: 0, output: 40, thoughts: 0, tool: 0 })],
    { parent: sid });
    p.register({ id: sid, provider: "gemini", transcript: main }); // the path the AfterAgent hook reports
    const r = usage.measure(p.state);
    assert.equal(r.tokens, 700 + 340);
    assert.equal(r.main_tokens, 700);
    assert.deepEqual(r.subagents.map((s) => [s.description, s.model, s.tokens]), [["map the module", "gemini-3.8-flash-lite", 340]]);
  });

  it("recent() lists sessions by their real id, for attach claims", () => {
    p.writeGemini(sid, [gHeader(sid), gUser(new Date(), "u1")]);
    assert.deepEqual(gemini.recent(Date.now() - 60_000).map((s) => s.id), [sid]);
    assert.deepEqual(gemini.recent(Date.now() + 60_000), []);
  });
});

describe("Antigravity", () => {
  const cid = "6737e363-ea15-40ca-8846-8aed02f73388";

  it("PLANNER_RESPONSE steps carry the tokens; input is already uncached", () => {
    p.writeAntigravity(cid, [
      aUser(at(minutes(1)), 0),
      aModel(at(minutes(1)), 1, { input: 27752, cache_read: 0, output: 152 }),
      aTool(at(minutes(2)), 2),
      aModel(at(minutes(3)), 3, { input: 2669, cache_read: 25704, output: 59 }),
      { step_index: 4, source: "SYSTEM", type: "SYSTEM_MESSAGE", status: "DONE", created_at: "2026-11-15T12:04:00Z", content: "x" },
    ]);
    p.register({ id: cid, provider: "antigravity" });
    const r = usage.measure(p.state);
    assert.deepEqual(r.providers, ["antigravity"]);
    assert.equal(r.tokens, 27752 + 152 + 2669 + 59);
    assert.equal(r.cache_read, 25704);
    assert.equal(r.scans[0].model_calls, 2);
    assert.equal(Math.round(r.active_s), 180);
    assert.ok(usage.markdown(r).includes("Antigravity transcripts, 1 session(s), 1 file(s)"));
  });

  it("found in the app, the CLI or the IDE folder; the hook's path wins", () => {
    for (const product of ["antigravity", "antigravity-cli", "antigravity-ide"]) {
      const id = `${product}-conv`;
      const f = p.writeAntigravity(id, [aUser(at(minutes(1)), 0), aModel(at(minutes(2)), 1)], { product });
      assert.deepEqual(antigravity.locate({ id }).map((x) => x.file), [f], product);
    }
    const elsewhere = p.writeTranscript("x", [aUser(at(minutes(1)), 0), aModel(at(minutes(2)), 1, { output: 7 })]);
    assert.deepEqual(antigravity.locate({ id: "unknown", transcript: elsewhere }).map((x) => x.file), [elsewhere]);
  });

  it("subagents are the conversations listed in <parent>/.system_generated/subagents/", () => {
    const child = "530c85df-940d-4805-9a68-00500161769a";
    const grandchild = "64af9ad4-c323-486b-8e1b-dea1d96d19ad";
    const link = (parentFile, id, role) => {
      const dir = path.join(path.dirname(path.dirname(parentFile)), "subagents");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({ conversationId: id,
        subagentDescriptor: { typeName: "research", role }, state: "SUBAGENT_STATE_ALIVE", spawnStepIndex: 2 }));
    };
    const parentFile = p.writeAntigravity(cid, [
      aUser(at(minutes(1)), 0),
      aModel(at(minutes(2)), 1, { extra: { tool_calls: [{ name: "invoke_subagent", args: { TypeName: "research", Role: "File Reader" } }] } }),
      // an id that merely appears in the text (a path, a listing) is not a subagent
      aTool(at(minutes(3)), 2, "see /tmp/988fdaa2-c284-4212-ba28-b0d9b9ea873f/scratch — subagent notes"),
    ]);
    const childFile = p.writeAntigravity(child, [aUser(at(minutes(3)), 0), aModel(at(minutes(5)), 1, { input: 500, cache_read: 0, output: 50 })]);
    p.writeAntigravity(grandchild, [aModel(at(minutes(6)), 1, { input: 70, cache_read: 0, output: 7 })]);
    p.writeAntigravity("988fdaa2-c284-4212-ba28-b0d9b9ea873f", [aModel(at(minutes(5)), 1, { input: 9999 })]);
    link(parentFile, child, "File Reader");
    link(childFile, grandchild, "Helper");
    p.register({ id: cid, provider: "antigravity" });
    const r = usage.measure(p.state);
    assert.deepEqual(r.subagents.map((s) => [s.description, s.type, s.tokens]), [["File Reader", "research", 550], ["Helper", "research", 77]]);
    assert.equal(r.tokens, 2060 + 550 + 77);
    assert.equal(r.main_tokens, 2060);
  });

  it("a transcript without token fields (older versions, the IDE) is time only — n/a, not zero", () => {
    const { input_tokens, cache_read_tokens, output_tokens, ...bare } = aModel(at(minutes(2)), 1);
    p.writeAntigravity(cid, [aUser(at(minutes(1)), 0), bare, { ...bare, step_index: 2, created_at: "2026-11-15T12:04:00Z" }], { product: "antigravity-ide" });
    p.writeState({ budget_tokens: "1k", budget_time: "1h" });
    p.register({ id: cid, provider: "antigravity" });
    const r = usage.measure(p.state);
    assert.equal(r.source, "transcripts");
    assert.equal(r.tokens, null);
    assert.equal(r.untracked_calls, 2);
    assert.equal(Math.round(r.active_s), 180); // time is still measured from the steps
    assert.equal(r.budget.status, "OK"); // the token limit cannot bite; the time limit can
    assert.ok(usage.budgetLine(r).includes("token limit not enforceable"));
    assert.ok(usage.markdown(r).includes("time only: 2 model call(s) without token counts"));
  });
});

describe("Claude Code", () => {
  it("messages without an id are not merged into one", () => {
    const noId = (d, o) => ({ type: "assistant", timestamp: d.toISOString(),
      message: { role: "assistant", model: "opus", usage: { input_tokens: 0, output_tokens: o } } });
    p.writeTranscript("s1", [user(at(minutes(1))), noId(at(minutes(2)), 100), noId(at(minutes(3)), 200)]);
    p.register("s1");
    assert.equal(usage.measure(p.state).tokens, 300);
  });

  it("unparsable lines are counted, not fatal", () => {
    const f = p.writeTranscript("s1", [user(at(minutes(1))), assistant(at(minutes(2)), "a")]);
    fs.appendFileSync(f, '{"type":"assistant","timestamp": broken\n');
    const s = claude.scan(f);
    assert.deepEqual([s.rows.length, s.skipped], [1, 1]);
  });
});

describe("Codex", () => {
  const tid = "019a8f3c-1111-7222-8333-444444444444";

  it("cumulative totals become per-call deltas; input includes cached, output includes reasoning", () => {
    p.writeCodex(tid, [
      cMeta(tid), cTurn(at(minutes(1))), cUser(at(minutes(1))), cItem(at(minutes(1))),
      cTokens(at(minutes(1)), { input: 1000, cached: 600, output: 100, reasoning: 40 }),
      cTokens(at(minutes(1)), { input: 1000, cached: 600, output: 100, reasoning: 40 }), // repeated (rate-limit update): no new call
      { timestamp: at(minutes(1)).toISOString(), type: "event_msg", payload: { type: "token_count", info: null, rate_limits: {} } },
      cItem(at(minutes(2))),
      cTokens(at(minutes(2)), { input: 3000, cached: 2400, output: 150, reasoning: 60 }),
      "not an object", // a line that parses but is no record
    ]);
    p.register({ id: tid, provider: "codex" });
    const r = usage.measure(p.state);
    assert.equal(r.source, "transcripts");
    assert.deepEqual(r.providers, ["codex"]);
    const m = r.by_model["gpt-5.5-codex"];
    assert.deepEqual([m.input, m.output, m.cache_read, m.cache_write], [400 + 200, 100 + 50, 600 + 1800, 0]);
    assert.equal(r.tokens, 750);
    assert.equal(r.scans[0].model_calls, 2);
    assert.equal(r.scans[0].skipped, 0);
    assert.equal(Math.round(r.active_s), 60);
  });

  it("a total that goes down is a fresh count (a resumed thread in a new process), not a negative delta", () => {
    p.writeCodex(tid, [cMeta(tid), cTurn(at(minutes(1))),
      cTokens(at(minutes(1)), { input: 500, cached: 0, output: 50 }),
      cTokens(at(minutes(30)), { input: 200, cached: 100, output: 20 })]);
    p.register({ id: tid, provider: "codex" });
    assert.equal(usage.measure(p.state).tokens, 550 + 120);
  });

  it("found by thread id (archived too); subagents spawned by the thread are added, unrelated threads are not", () => {
    const child = "019a8f3c-2222-7222-8333-444444444444";
    const grandchild = "019a8f3c-3333-7222-8333-444444444444";
    const main = p.writeCodex(tid, [cMeta(tid), cTurn(at(minutes(1))), cTokens(at(minutes(1)), { input: 100, output: 10 })]);
    p.writeCodex(child, [cMeta(child, { parent: tid }), cTurn(at(minutes(2))), cTokens(at(minutes(2)), { input: 500, output: 50 })], { stamp: "2026-11-15T12-02-00" });
    p.writeCodex(grandchild, [cMeta(grandchild, { parent: child }), cTokens(at(minutes(3)), { input: 70, output: 7 })], { stamp: "2026-11-15T12-03-00" });
    p.writeCodex("019a8f3c-9999-7222-8333-444444444444", [cMeta("019a8f3c-9999-7222-8333-444444444444"), cTokens(at(minutes(2)), { input: 9999 })]);
    const files = codex.locate({ id: tid });
    assert.equal(files[0].file, main);
    assert.deepEqual(files.map((f) => f.kind), ["main", "subagent", "subagent"]);
    p.register({ id: tid, provider: "codex" });
    assert.equal(usage.measure(p.state).tokens, 110 + 550 + 77);

    const archived = path.join(p.home, ".codex", "archived_sessions", path.basename(main));
    fs.mkdirSync(path.dirname(archived), { recursive: true });
    fs.renameSync(main, archived);
    assert.equal(codex.locate({ id: tid, transcript: main })[0].file, archived);
    assert.equal(codex.locate({ id: "019a8f3c-0000-7222-8333-444444444444" }).length, 0);
  });

  it("CODEX_HOME moves the whole tree", () => {
    const f = p.writeCodex(tid, [cMeta(tid)]);
    const alt = path.join(p.tmp, "alt-codex");
    fs.cpSync(path.join(p.home, ".codex"), alt, { recursive: true });
    fs.rmSync(path.join(p.home, ".codex"), { recursive: true });
    process.env.CODEX_HOME = alt;
    assert.equal(codex.locate({ id: tid })[0].file, f.replace(path.join(p.home, ".codex"), alt));
    assert.deepEqual(codex.recent(0).map((x) => x.id), [tid]);
  });
});

describe("one run, several agents", () => {
  it("sessions of different agents add up under the same metric", () => {
    const gid = "cd82db55-1111-4222-8333-444444444444";
    const aid = "6737e363-ea15-40ca-8846-8aed02f73388";
    p.writeTranscript("c1", [user(at(minutes(1))), assistant(at(minutes(2)), "a")]); // 1110
    p.writeGemini(gid, [gHeader(gid), gUser(at(minutes(20)), "u1"), gModel(at(minutes(21)), "m1")]); // 700
    p.writeAntigravity(aid, [aUser(at(minutes(40)), 0), aModel(at(minutes(41)), 1)]); // 2060
    p.register("c1", { id: gid, provider: "gemini" }, { id: aid, provider: "antigravity" });
    const r = usage.measure(p.state);
    assert.equal(r.tokens, 1110 + 700 + 2060);
    assert.deepEqual(r.providers.sort(), ["antigravity", "claude", "gemini"]);
    assert.equal(Math.round(r.active_s), 180); // three one-minute stretches; the gaps between agents are idle
  });

  it("an attached session whose transcript cannot be found: clock, tokens n/a, and the doctor says so", () => {
    p.writeState({ started: new Date(Date.now() - minutes(10)), budget_tokens: "1M", budget_time: "1h" });
    p.register({ id: "missing-conv", provider: "antigravity" });
    const r = usage.measure(p.state);
    assert.equal(r.source, "clock");
    assert.equal(r.tokens, null);
    assert.ok(usage.budgetLine(r).includes("token limit not enforceable"));
    assert.equal(r.budget.status, "OK"); // the time budget still applies
    const d = p.run("usage.mjs", ["--doctor"]).stdout;
    assert.ok(d.includes("antigravity:missing-conv — TRANSCRIPT NOT FOUND"));
    assert.ok(d.includes("wall clock only"));
    assert.ok(usage.markdown(r).includes("n/a (no transcript of an attached session"));
  });

  it("--doctor shows where every number comes from", () => {
    const f = p.writeTranscript("c1", [user(at(minutes(1))), assistant(at(minutes(2)), "a")]);
    p.register("c1");
    const d = p.run("usage.mjs", ["--doctor"]).stdout;
    assert.ok(d.includes("session claude:c1 — 1 file(s)"));
    assert.ok(d.includes(fs.realpathSync(f)) || d.includes(f));
    assert.ok(d.includes("2 line(s), 1 model call(s) counted, 0 unparsable"));
  });
});

describe("default budget", () => {
  const withoutBudgetKeys = () => {
    const f = `${p.state}/STATE.md`;
    fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace(/^budget_(time|tokens): .*\n/gm, ""));
  };
  it("4h / 10M when neither STATE.md nor the config sets one", () => {
    withoutBudgetKeys();
    const lim = usage.measure(p.state).limits;
    assert.deepEqual([lim.time_s, lim.tokens], [4 * 3600, 10_000_000]);
    assert.equal(usage.DEFAULT_BUDGET.time, "4h");
  });
  it("an empty config value is unset; none / 0 mean no limit", () => {
    withoutBudgetKeys();
    p.write(".ai/long-run.yml", 'limits:\n  max_duration: ""\n  max_tokens: 0\n');
    let lim = usage.measure(p.state).limits;
    assert.deepEqual([lim.time_s, lim.tokens], [4 * 3600, null]);
    p.write(".ai/long-run.yml", 'limits:\n  max_duration: "none"\n  max_tokens: "2M"\n');
    lim = usage.measure(p.state).limits;
    assert.deepEqual([lim.time_s, lim.tokens], [null, 2_000_000]);
  });
  it("STATE.md `none` is the user's explicit choice and wins", () => {
    p.write(".ai/long-run.yml", 'limits:\n  max_duration: "1h"\n');
    const lim = usage.measure(p.state).limits; // the fixture writes budget_time: none
    assert.deepEqual([lim.time_s, lim.tokens], [null, null]);
  });
});
