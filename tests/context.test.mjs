/** Context use per agent: now, peak, compactions, window (agent's own or config) and run time. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { agentDetails, contextLine, contextWindow } from "../scripts/activity.mjs";
import * as claude from "../scripts/providers/claude.mjs";
import { project } from "./helpers.mjs";

let p;
beforeEach(() => { p = project(); });
afterEach(() => p.cleanup());

const msg = (iso, id, input, read, write) => JSON.stringify({ type: "assistant", timestamp: iso,
  message: { id, model: "claude-opus-5-5", role: "assistant", content: [{ type: "text", text: "x" }],
    usage: { input_tokens: input, cache_read_input_tokens: read, cache_creation_input_tokens: write, output_tokens: 50 } } });

function transcript() {
  const f = path.join(p.root, "t.jsonl");
  fs.writeFileSync(f, [
    JSON.stringify({ type: "user", timestamp: "2026-11-28T10:00:00.000Z", message: { role: "user", content: "go" } }),
    msg("2026-11-28T10:01:00.000Z", "m1", 10, 100_000, 20_000),
    msg("2026-11-28T10:01:00.000Z", "m1", 10, 100_000, 20_000), // same message, another content block
    msg("2026-11-28T10:20:00.000Z", "m2", 10, 280_000, 10_000),
    JSON.stringify({ type: "system", subtype: "compact_boundary", timestamp: "2026-11-28T10:21:00.000Z", compactMetadata: { trigger: "auto", preTokens: 290_010, durationMs: 60_000 } }),
    msg("2026-11-28T10:30:00.000Z", "m3", 10, 40_000, 5_000),
  ].join("\n") + "\n");
  return f;
}

describe("context", () => {
  it("reads the context of each request, its peak and the compactions from a Claude transcript", () => {
    const c = claude.context(transcript());
    assert.equal(c.requests, 3, "one message written per content block counts once");
    assert.equal(c.now, 45_010);
    assert.equal(c.peak, 290_010);
    assert.deepEqual(c.compactions.map((x) => [x.trigger, x.pre]), [["auto", 290_010]]);
  });

  it("the window comes from the agent, else config (number or a map by model), else is unknown", () => {
    assert.equal(contextWindow(p.root, "claude-opus-5-5"), null);
    assert.deepEqual(contextWindow(p.root, "gpt-x", 272_000), { tokens: 272_000, source: "agent" });
    p.write(".ai/long-run.yml", "context_window:\n  opus: 1000000\n  sonnet-5: 500000\n  default: 200000\n");
    assert.equal(contextWindow(p.root, "claude-opus-5-5").tokens, 1_000_000);
    assert.equal(contextWindow(p.root, "claude-sonnet-5-5").tokens, 500_000);
    assert.equal(contextWindow(p.root, "claude-haiku-5-5").tokens, 200_000);
    p.write(".ai/long-run.yml", "context_window: 400000\n");
    assert.equal(contextWindow(p.root, "anything").tokens, 400_000);
  });

  it("gives free space, percentage and run time; a finished agent's time stops at its last event", () => {
    p.write(".ai/long-run.yml", "context_window: 1000000\n");
    const f = transcript();
    const done = agentDetails(claude, f, { root: p.root, state: "done", now: Date.parse("2026-11-28T12:00:00Z") });
    assert.equal(done.context.free, 954_990);
    assert.equal(done.context.pct, 4.5);
    assert.deepEqual([done.runtime.seconds, done.runtime.running], [30 * 60, false]);
    const live = agentDetails(claude, f, { root: p.root, state: "active", now: Date.parse("2026-11-28T10:40:00Z") });
    assert.deepEqual([live.runtime.seconds, live.runtime.running], [40 * 60, true]);
    assert.match(contextLine(done.context), /context 45k \/ 1M \(5%\) · free 955k · peak 290k · compacted 1× \(290k\)/);
  });
});
