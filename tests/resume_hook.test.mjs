/** SessionStart(compact) hook: the owning session is told where its run stands. */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { missingHooks } from "../scripts/env.mjs";
import { decide } from "../scripts/resume-hook.mjs";
import { project } from "./helpers.mjs";

let p;
beforeEach(() => {
  p = project();
  p.writeState();
  p.register({ id: "sess-main", provider: "claude" });
});
afterEach(() => p.cleanup());

const call = (extra = {}) => decide({ session_id: "sess-main", cwd: p.root, hook_event_name: "SessionStart", source: "compact", ...extra }, {}, "claude-code");

describe("resume hook", () => {
  it("after a compaction, says the run, the next step and the open criteria", () => {
    assert.match(call(), /compacted[\s\S]*In progress: T1\nNext step: T2\nOpen criteria: D1/);
  });

  it("stays quiet on a normal start, for other sessions and when the run is over", () => {
    assert.equal(call({ source: "startup" }), "");
    assert.equal(call({ session_id: "other" }), "");
    p.writeState({ status: "DONE" });
    assert.equal(call(), "");
  });

  it("is installed by install-hook.sh, and env.mjs notices when it is missing", () => {
    assert.equal(p.run("install-hook.sh", ["--env", "claude-code"]).status, 0);
    const s = JSON.parse(p.read(".claude/settings.local.json"));
    assert.equal(s.hooks.SessionStart[0].matcher, "compact");
    assert.deepEqual(missingHooks(p.root, "claude-code"), []);
    delete s.hooks.SessionStart;
    p.write(".claude/settings.local.json", JSON.stringify(s));
    assert.deepEqual(missingHooks(p.root, "claude-code"), ["compaction resume (SessionStart)"]);
  });
});
