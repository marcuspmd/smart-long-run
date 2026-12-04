/** edit-guard: the main session of a run IN_PROGRESS does not poll with sleep loops — background + notification instead. */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { decide, pollingLoop } from "../scripts/edit-guard.mjs";
import { project } from "./helpers.mjs";

let p;
const SID = "sess-main";
const call = (command, extra = {}) => decide({ session_id: SID, cwd: p.root, hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, ...extra }, {});

beforeEach(() => {
  p = project();
  p.writeState({ phase: "execution" });
  p.register({ id: SID, provider: "claude" });
});
afterEach(() => p.cleanup());

describe("pollingLoop", () => {
  it("finds a for/while/until loop that sleeps", () => {
    assert.ok(pollingLoop('until grep -q "exit=" run.out 2>/dev/null; do sleep 5; done; tail -3 run.out'));
    assert.ok(pollingLoop("cd /x && for i in $(seq 1 56); do pgrep -f jest >/dev/null && { sleep 10; continue; }; break; done"));
    assert.ok(pollingLoop("while ! curl -s localhost:3000; do sleep 2; done"));
  });
  it("leaves loops without sleep, a lone sleep and quoted text alone", () => {
    assert.equal(pollingLoop("for f in src/*.ts; do wc -l $f; done"), null);
    assert.equal(pollingLoop("sleep 2 && curl localhost"), null);
    assert.equal(pollingLoop("echo 'while true; do sleep 1; done'"), null);
  });
});

describe("edit guard — polling", () => {
  it("denies the main session, names the background way, lets subagents and other sessions through", () => {
    const loop = "until grep -q done run.out; do sleep 5; done";
    assert.match(call(loop), /polls.*run_in_background.*notif/);
    assert.equal(call(loop, { agent_id: "a1", agent_type: "general-purpose" }), null);
    assert.equal(call(loop, { session_id: "someone-else" }), null);
  });
  it("limits.no_polling: false turns it off", () => {
    p.write(".ai/long-run.yml", "limits:\n  no_polling: false\n");
    assert.equal(call("until grep -q done run.out; do sleep 5; done"), null);
  });
});
