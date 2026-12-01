import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import * as usage from "../scripts/usage.mjs";
import { T0, assistant, at, local, minutes, project, user } from "./helpers.mjs";

const near = (a, b, delta) => assert.ok(Math.abs(a - b) <= delta, `${a} not within ${delta} of ${b}`);

describe("parsers", () => {
  it("durations", () => {
    assert.equal(usage.parseDuration("90m"), 5400);
    assert.equal(usage.parseDuration("3h"), 10800);
    assert.equal(usage.parseDuration("1h30m"), 5400);
    assert.equal(usage.parseDuration("45"), 2700); // bare number = minutes
    for (const none of ["", "none", "0", null, "nonsense"]) assert.equal(usage.parseDuration(none), null);
  });

  it("tokens", () => {
    assert.equal(usage.parseTokens("5M"), 5_000_000);
    assert.equal(usage.parseTokens("500k"), 500_000);
    assert.equal(usage.parseTokens("1.5m"), 1_500_000);
    assert.equal(usage.parseTokens("2_000_000"), 2_000_000);
    for (const none of ["", "none", "0", null, "lots"]) assert.equal(usage.parseTokens(none), null);
  });

  it("format", () => {
    assert.equal(usage.fmtTok(950), "950");
    assert.equal(usage.fmtTok(12_340), "12.3k");
    assert.equal(usage.fmtTok(1_900_000), "1.9M");
    assert.equal(usage.fmtDur(130 * 60), "2h10");
    assert.equal(usage.fmtDur(45 * 60), "45m");
  });
});

describe("measure", () => {
  let p;
  beforeEach(() => { p = project(); });
  afterEach(() => p.cleanup());

  it("dedupes messages and excludes cache reads", () => {
    p.writeState();
    const a = assistant(at(minutes(1)), "m1", { i: 10, o: 100, cw: 1000, cr: 5000 });
    p.writeTranscript("s1", [user(at(minutes(0.5))), a, a, a]); // one message, three content blocks
    p.register("s1");
    const r = usage.measure(p.state);
    assert.equal(r.source, "transcripts");
    assert.equal(r.tokens, 1110); // input + output + cache writes, once
    assert.equal(r.cache_read, 5000);
    assert.equal(r.by_model.flash.tokens, 1110);
  });

  it("handles transcripts with more events than a spread can take", () => {
    p.writeState();
    const n = 200_000; // push(...events) / Math.max(...events) throw RangeError above ~120k
    const events = Array.from({ length: n }, (_, k) => user(at(minutes(1) + k * 1000)));
    p.writeTranscript("s1", [...events, assistant(at(minutes(2)), "m1")]);
    p.writeTranscript("s1", events, { subagent: "big" });
    p.writeTranscript("s1", [assistant(at(minutes(3)), "m2")], { subagent: "big" });
    p.register("s1");
    const r = usage.measure(p.state);
    assert.equal(r.source, "transcripts");
    assert.equal(r.subagents.length, 1);
    near(r.subagents[0].duration_s, n - 1, 0.01); // events 1 s apart (fixtures keep whole seconds)
  });

  it("only counts since started", () => {
    p.writeState({ started: T0 });
    p.writeTranscript("s1", [assistant(at(-minutes(30)), "old", { o: 9999 }),
      user(at(minutes(1))), assistant(at(minutes(2)), "new", { o: 100, cw: 0, i: 0 })]);
    p.register("s1");
    assert.equal(usage.measure(p.state).tokens, 100);
  });

  it("active time drops idle gaps", () => {
    p.writeState();
    p.writeTranscript("s1", [user(at(minutes(1))), assistant(at(minutes(6)), "a"), // 5 min of work
      user(at(minutes(46))), assistant(at(minutes(51)), "b")]); // 40 min idle, then 5 min
    p.register("s1");
    near(usage.measure(p.state).active_s, 600, 1);
  });

  it("subagents are counted and listed", () => {
    p.writeState();
    p.writeTranscript("s1", [user(at(minutes(1))), assistant(at(minutes(2)), "main", { model: "pro" })]);
    p.writeTranscript("s1", [user(at(minutes(2))), assistant(at(minutes(5)), "sub", { model: "flash-lite", i: 0, o: 50, cw: 0 })],
      { subagent: "abc", meta: { agentType: "Explore", description: "map module" } });
    p.register("s1");
    const r = usage.measure(p.state);
    assert.equal(r.tokens, 1110 + 50);
    assert.equal(r.main_tokens, 1110);
    assert.equal(r.subagents.length, 1);
    const s = r.subagents[0];
    assert.deepEqual([s.description, s.type, s.model, s.tokens], ["map module", "Explore", "flash-lite", 50]);
    near(s.duration_s, 180, 1);
    assert.ok(usage.markdown(r).includes("| map module | Explore | flash-lite | 50 | 3m |"));
  });

  it("a run resumed in another session lists each main session with its own tokens and model", () => {
    p.writeState();
    p.writeTranscript("s1", [user(at(minutes(1))), assistant(at(minutes(2)), "a", { model: "opus" })]);
    p.writeTranscript("s2", [user(at(minutes(3))), assistant(at(minutes(4)), "b", { model: "sonnet", i: 0, o: 40, cw: 0 })]);
    p.register("s1", "s2");
    const r = usage.measure(p.state);
    assert.equal(r.main_tokens, 1110 + 40);
    assert.deepEqual(r.mains.map((m) => [m.session, m.tokens, m.model]), [["s1", 1110, "opus"], ["s2", 40, "sonnet"]]);
  });

  it("context read, what was carried in before any work, and the relative cost", () => {
    p.writeState();
    // main: 2 requests of context 6110 (i 10 + cw 1000 + cr 5000 + … ) — first one is the fixed start
    p.writeTranscript("s1", [user(at(minutes(1))), assistant(at(minutes(2)), "a"), assistant(at(minutes(3)), "b", { cr: 9000 })]);
    p.writeTranscript("s1", [user(at(minutes(2))), assistant(at(minutes(4)), "c", { i: 0, o: 10, cw: 0, cr: 2000 })], { subagent: "x" });
    p.register("s1");
    const r = usage.measure(p.state);
    assert.equal(r.context.read, 6010 + 10010 + 2000);
    assert.equal(r.context.requests, 3);
    assert.equal(r.context.main_start, 6010);
    assert.equal(r.context.sub_start, 2000);
    assert.equal(r.context.fixed, 6010 * 2 + 2000);
    assert.equal(r.context.fixed_pct, Math.round(((6010 * 2 + 2000) / 18020) * 100));
    // input 20, output 210, cache writes 2000, cache reads 16000
    assert.equal(r.cost.total, Math.round(20 + 210 * 5 + 2000 * 1.25 + 16000 * 0.1));
    const md = usage.markdown(r);
    assert.match(md, /\*\*Relative cost:\*\* ≈ [\d.]+k input-token equivalents — \d+% of it cache reads/);
    assert.match(md, /\*\*Context:\*\* 18k read over 3 request\(s\)\. Carried in before any run work: main session 6k \(fixed start 6k: system prompt[^)]*\); subagents ~2k each — re-read by every request, 78% of all context read/);
  });

  it("a session that is not attached to the run is never counted", () => {
    p.writeState({ started: new Date(Date.now() - minutes(10)) });
    p.writeTranscript("s9", [user(new Date(Date.now() - minutes(5))), assistant(new Date(Date.now() - minutes(4)), "x")]);
    const r = usage.measure(p.state);
    assert.equal(r.source, "clock"); // another session of the same project: not ours
    assert.equal(r.tokens, null);
  });

  it("no transcripts uses the wall clock", () => {
    p.writeState({ started: new Date(Date.now() - minutes(30)), budget_time: "1h", budget_tokens: "1M" });
    const r = usage.measure(p.state);
    assert.equal(r.source, "clock");
    assert.equal(r.tokens, null);
    near(r.active_s, 1800, 90);
    assert.equal(r.budget.status, "OK"); // token limit cannot be enforced, time can
    assert.ok(usage.budgetLine(r).includes("not enforceable"));
  });
});

describe("budget", () => {
  let p;
  beforeEach(() => { p = project(); });
  afterEach(() => p.cleanup());

  const runWith = (state = {}) => {
    p.writeState(state);
    fs.rmSync(path.join(p.projectDir(), "s1.jsonl"), { force: true });
    p.writeTranscript("s1", [user(at(minutes(1))), assistant(at(minutes(11)), "a", { i: 0, o: 0, cw: 1000 })]);
    p.register("s1");
    return usage.measure(p.state).budget;
  };

  it("thresholds", () => {
    assert.equal(runWith().status, "NONE");
    assert.equal(runWith({ budget_tokens: "2000" }).status, "OK");
    assert.equal(runWith({ budget_tokens: "1100" }).status, "WARN"); // 91%
    let b = runWith({ budget_tokens: "900" });
    assert.deepEqual([b.status, b.reason], ["EXCEEDED", "token_limit"]);
    b = runWith({ budget_time: "5m" }); // 10 min used
    assert.deepEqual([b.status, b.reason], ["EXCEEDED", "time_limit"]);
  });

  it("budget_since opens a new window", () => {
    p.writeState({ budget_tokens: "1500", budget_since: local(at(minutes(20))) });
    p.writeTranscript("s1", [user(at(minutes(1))), assistant(at(minutes(2)), "before", { i: 0, o: 0, cw: 1000 }),
      user(at(minutes(21))), assistant(at(minutes(22)), "after", { i: 0, o: 0, cw: 500 })]);
    p.register("s1");
    const r = usage.measure(p.state);
    assert.equal(r.tokens, 1500); // whole run
    assert.equal(r.window.tokens, 500); // since the resume
    assert.equal(r.budget.status, "OK");
  });

  it("config default when STATE.md has no budget keys", () => {
    p.write(".ai/long-run.yml", 'limits:\n  max_tokens: "1k"\n');
    p.writeState();
    const f = path.join(p.state, "STATE.md");
    fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace("budget_tokens: none\n", ""));
    p.writeTranscript("s1", [user(at(minutes(1))), assistant(at(minutes(2)), "a")]);
    p.register("s1");
    assert.equal(usage.measure(p.state).budget.status, "EXCEEDED");
  });
});

describe("checkpoint", () => {
  let p;
  beforeEach(() => { p = project(); });
  afterEach(() => p.cleanup());
  const meta = () => JSON.parse(fs.readFileSync(path.join(p.state, "usage.json"), "utf8"));
  const log = () => fs.readFileSync(path.join(p.state, "LOG.md"), "utf8");

  it("a DONE run stops pointing at phase 4; the agent's own next step and a PAUSED pointer stay", () => {
    const st = path.join(p.state, "STATE.md");
    const withNext = (status, next) => {
      p.writeState({ phase: "report", status });
      fs.writeFileSync(st, fs.readFileSync(st, "utf8").replace(/## Next step\n[\s\S]*$/, `## Next step\n${next}\n`));
    };
    withNext("DONE", "- todos os passos feitos: fase 4 (verificação) — verify.mjs, verificador independente, guard.mjs check");
    usage.checkpoint(p.state);
    assert.match(fs.readFileSync(st, "utf8"), /## Next step\n- nenhum: run concluída \(DONE\)/);
    assert.doesNotMatch(fs.readFileSync(st, "utf8"), /fase 4/);
    withNext("PAUSED", "- every step done: phase 4 (verification) — verify.mjs, independent verifier, guard.mjs check");
    usage.checkpoint(p.state);
    assert.match(fs.readFileSync(st, "utf8"), /phase 4/, "a paused run keeps its resume pointer");
    withNext("DONE", "- push the branch once the user agrees");
    usage.checkpoint(p.state);
    assert.match(fs.readFileSync(st, "utf8"), /push the branch/);
  });

  it("phase snapshots, session registration and log", () => {
    p.writeState({ phase: "contract", budget_tokens: "2000" });
    const f = p.writeTranscript("s1", [user(at(minutes(1))), assistant(at(minutes(2)), "a")]);
    usage.checkpoint(p.state, "s1");
    assert.deepEqual(meta().sessions.map((s) => s.id), ["s1"]);
    assert.deepEqual(meta().phases.map((x) => x.phase), ["contract"]);

    p.writeState({ phase: "execution", budget_tokens: "2000" });
    usage.checkpoint(p.state, "s1"); // phase changed → snapshot, then the work of the new phase
    fs.appendFileSync(f, JSON.stringify(user(at(minutes(3)))) + "\n" + JSON.stringify(assistant(at(minutes(4)), "b")) + "\n");
    const r = usage.checkpoint(p.state, "s1");
    assert.deepEqual(r.phases.map((x) => [x.phase, x.tokens]), [["contract", 1110], ["execution", 1110]]);
    assert.ok(log().includes("usage: contract → execution"));
    assert.ok(log().includes("BUDGET EXCEEDED"));
    usage.checkpoint(p.state, "s1"); // same status again: logged only once
    assert.equal(log().split("BUDGET EXCEEDED").length - 1, 1);
  });

  it("a finished run stops counting", () => {
    p.writeState({ status: "DONE" });
    const f = p.writeTranscript("s1", [user(at(minutes(1))), assistant(at(minutes(2)), "a")]);
    usage.checkpoint(p.state, "s1");
    const m = meta();
    m.ended = at(minutes(3)).toISOString();
    fs.writeFileSync(path.join(p.state, "usage.json"), JSON.stringify(m));
    fs.appendFileSync(f, JSON.stringify(assistant(at(minutes(10)), "later", { o: 7777 })) + "\n"); // after the run ended
    assert.equal(usage.measure(p.state).tokens, 1110);
  });
});

describe("budget check", () => {
  let p;
  beforeEach(() => { p = project(); });
  afterEach(() => p.cleanup());

  it("a warning already shown in the run comes back as one short line", async () => {
    p.writeState();
    p.register("s1");
    const w = ["PLAN.md is still the template: run `plan.mjs draft --force`, then detail every step"];
    const meta = p.meta();
    // simulate: shown once
    meta.warned = w;
    fs.writeFileSync(path.join(p.state, "usage.json"), JSON.stringify(meta));
    const waves = await import("../scripts/waves.mjs");
    const first = waves.planWarnings(p.state);
    const lines = await usage.budgetCheck(p.state, { session: { id: "s1" } });
    assert.match(lines[0], /^budget: /);
    for (const x of first) {
      const full = lines.some((l) => l === `WARNING: ${x}`);
      assert.equal(full, !w.includes(x), x);
    }
    const again = await usage.budgetCheck(p.state, { session: { id: "s1" } });
    assert.ok(!again.some((l) => l.startsWith("WARNING: ")), "nothing repeated in full");
    if (first.length) assert.ok(again.some((l) => l.startsWith("WARNING (still open, shown before): ")));
    const all = await usage.budgetCheck(p.state, { session: { id: "s1" }, allWarnings: true });
    assert.equal(all.filter((l) => l.startsWith("WARNING: ")).length, first.length);
  });
});
