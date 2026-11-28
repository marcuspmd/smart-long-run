/** Dashboard agent cards: a subagent that answered is "done" and leaves "Agents now". */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { agentState } from "../scripts/activity.mjs";

const now = 1_000_000_000;
const ag = (kind, events) => ({ kind, events, last: events.length ? events[events.length - 1].ts : null });

describe("agent state", () => {
  it("a subagent whose turn ended on its answer is done, even seconds later", () => {
    assert.equal(agentState(ag("subagent", [{ ts: now - 5_000, kind: "say", final: true }]), { now }), "done");
  });
  it("a subagent still calling tools is active, then idle — not done", () => {
    assert.equal(agentState(ag("subagent", [{ ts: now - 10_000, kind: "tool" }]), { now }), "active");
    assert.equal(agentState(ag("subagent", [{ ts: now - 600_000, kind: "tool" }]), { now }), "idle");
  });
  it("without an end-of-turn marker (other agents), a last answer quiet for 2 min counts as done", () => {
    assert.equal(agentState(ag("subagent", [{ ts: now - 30_000, kind: "say" }]), { now }), "active");
    assert.equal(agentState(ag("subagent", [{ ts: now - 180_000, kind: "say" }]), { now }), "done");
  });
  it("the main session is never done while the run is open; everything is once it ends", () => {
    assert.equal(agentState(ag("main", [{ ts: now - 5_000, kind: "say", final: true }]), { now }), "active");
    assert.equal(agentState(ag("main", [{ ts: now - 600_000, kind: "say", final: true }]), { now }), "idle");
    assert.equal(agentState(ag("main", [{ ts: now - 600_000, kind: "tool" }]), { now, runOver: true }), "done");
    assert.equal(agentState(ag("subagent", [{ ts: now - 1_000, kind: "tool" }]), { now, runOver: true }), "done");
  });
});
