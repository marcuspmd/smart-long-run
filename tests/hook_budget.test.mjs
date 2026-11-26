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
    assert.equal(hook(), null); // told twice: let it stop
  });

  it("a paused run is never blocked", () => {
    p.writeState({ status: "PAUSED", budget_time: "5m" });
    assert.equal(hook(), null);
    assert.ok("ended" in JSON.parse(fs.readFileSync(path.join(p.state, "usage.json"), "utf8")));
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
