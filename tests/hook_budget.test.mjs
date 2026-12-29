import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { assistant, at, minutes, project, user } from "./helpers.mjs";

describe("Stop hook and budget", () => {
  let p;
  beforeEach(() => {
    p = project();
    p.writeTranscript("s1", [user(at(minutes(1))), assistant(at(minutes(11)), "a")]);
    p.register("s1"); // the hook only acts on the run its session is attached to
  });
  afterEach(() => p.cleanup());

  const hook = () => {
    const r = p.run("status.mjs", ["--hook"], { input: JSON.stringify({ session_id: "s1", cwd: p.root }) });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim() ? JSON.parse(r.stdout) : null;
  };

  it("over budget blocks to pause, then lets it stop", () => {
    p.writeState({ budget_time: "5m" });
    for (let i = 0; i < 2; i++) {
      const out = hook();
      assert.equal(out.decision, "block");
      assert.ok(out.reason.includes("status: PAUSED"));
      assert.ok(out.reason.includes("stop_reason: time_limit"));
    }
    assert.equal(hook(), null); // told twice: the hook pauses the run itself and lets it stop
    const st = fs.readFileSync(path.join(p.state, "STATE.md"), "utf8");
    assert.match(st, /^status: PAUSED/m);
    assert.match(st, /^stop_reason: time_limit/m);
    assert.equal(hook(), null); // a paused run is never blocked
  });

  it("a paused run is never blocked", () => {
    p.writeState({ status: "PAUSED", budget_time: "5m" });
    assert.equal(hook(), null);
    assert.ok("ended" in JSON.parse(fs.readFileSync(path.join(p.state, "usage.json"), "utf8")));
  });

  it("the turn that closes the run is counted up to its end, later turns are not", () => {
    const meta = () => JSON.parse(fs.readFileSync(path.join(p.state, "usage.json"), "utf8"));
    const f = path.join(p.projectDir(), "s1.jsonl");
    const add = (...entries) => fs.appendFileSync(f, entries.map((e) => JSON.stringify(e) + "\n").join(""));
    const now = Date.now();
    p.writeState({ status: "DONE", started: new Date(now - minutes(30)) });
    fs.writeFileSync(path.join(p.state, "DONE.md"), "- [x] D1 — x | verify: by hand | attempts: 0\n");
    fs.writeFileSync(path.join(p.state, "REPORT.md"), "# Report\n\n## What was done\n\nD1 built: x.ts with the parser and its tests, by hand check.\n");
    fs.writeFileSync(f, "");
    add(user(new Date(now - minutes(20))), assistant(new Date(now - minutes(19)), "work"));
    // the agent sets DONE and runs usage.mjs: the end mark is "now"…
    const u1 = p.run("usage.mjs", ["--json"]);
    assert.equal(JSON.parse(u1.stdout).tokens, 1110);
    const first = p.run("usage.mjs", ["--oneline"]);
    assert.equal(first.status, 0, first.stderr);
    const endedByAgent = meta().ended;
    // …then it writes the report to the user in the same turn, and the turn ends
    add(assistant(new Date(Date.now() + 1500), "final message", { i: 0, o: 500, cw: 0 }));
    const wait = Date.now() + 2100;
    while (Date.now() < wait) { /* let the clock pass the final message */ }
    assert.equal(hook(), null);
    assert.ok(meta().ended_at_turn_end);
    assert.ok(Date.parse(meta().ended) > Date.parse(endedByAgent));
    assert.equal(JSON.parse(p.run("usage.mjs", ["--json"]).stdout).tokens, 1110 + 500);
    // a later turn of the same session is other work: the end mark does not move again
    const closed = meta().ended;
    add(assistant(new Date(Date.now() + 1500), "unrelated", { i: 0, o: 9000, cw: 0 }));
    const wait2 = Date.now() + 2100;
    while (Date.now() < wait2) { /* idem */ }
    assert.equal(hook(), null);
    assert.equal(meta().ended, closed);
    assert.equal(JSON.parse(p.run("usage.mjs", ["--json"]).stdout).tokens, 1610);
  });

  it("WARN adds wrap-up to the normal block", () => {
    p.writeState({ budget_tokens: "1200" }); // 1110 used → 92%
    const out = hook();
    assert.equal(out.decision, "block");
    assert.ok(out.reason.includes("open criteria"));
    assert.ok(out.reason.includes("Wrap up"));
  });

  it("LONGRUN_MAX_CONTINUES=0 never forces a continuation", () => {
    p.writeState();
    const r = p.run("status.mjs", ["--hook"], {
      input: JSON.stringify({ session_id: "s1", cwd: p.root }), env: { LONGRUN_MAX_CONTINUES: "0" } });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), "");
  });

  it("no budget keeps the old behavior", () => {
    p.writeState();
    const out = hook();
    assert.ok(out.reason.includes("open criteria"));
    assert.ok(!out.reason.toLowerCase().includes("budget"));
  });
});
