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

describe("context of the other agents, the status line and the learned history", () => {
  it("Antigravity: a CHECKPOINT step is a compaction; context = input + cache read", async () => {
    const ag = await import("../scripts/providers/antigravity.mjs");
    const f = path.join(p.root, "ag.jsonl");
    const step = (i, t, extra) => JSON.stringify({ step_index: i, created_at: `2026-11-28T10:0${i}:00Z`, type: t, ...extra });
    fs.writeFileSync(f, [step(1, "USER_INPUT"), step(2, "PLANNER_RESPONSE", { input_tokens: 2000, cache_read_tokens: 248000, output_tokens: 10 }),
      step(3, "CHECKPOINT", { content: "# Resuming from a compaction" }), step(4, "PLANNER_RESPONSE", { input_tokens: 30000, cache_read_tokens: 1000 })].join("\n"));
    const c = ag.context(f);
    assert.deepEqual([c.now, c.peak, c.compactions[0].pre], [31000, 250000, 250000]);
  });

  it("Gemini CLI: no compaction record, so a drop by more than half is reported as inferred", async () => {
    const gm = await import("../scripts/providers/gemini.mjs");
    const f = path.join(p.root, "session-x.jsonl");
    const m = (id, min, input) => JSON.stringify({ id, timestamp: `2026-11-28T10:${min}:00Z`, type: "gemini", model: "gemini-pro", tokens: { input, output: 1 } });
    fs.writeFileSync(f, [JSON.stringify({ sessionId: "s", kind: "main" }), m("a", "01", 100000), m("b", "02", 180000), m("c", "03", 40000)].join("\n"));
    const c = gm.context(f);
    assert.deepEqual(c.compactions.map((x) => [x.trigger, x.pre]), [["inferred", 180000]]);
  });

  it("the status line records the window per session and per model; config wins, then the status line", async () => {
    const cw = await import("../scripts/context-window.mjs");
    const { line } = await import("../scripts/statusline.mjs");
    const payload = { session_id: "s-main", model: { id: "claude-opus-5-5" }, cwd: p.root,
      context_window: { context_window_size: 1_000_000, current_usage: { input_tokens: 5, cache_read_input_tokens: 400_000, cache_creation_input_tokens: 5_000 }, used_percentage: 41 } };
    assert.equal(cw.recordLive(payload), true);
    assert.match(line(payload), /^ctx 41% · 405k\/1M/);
    const live = cw.readLive();
    assert.deepEqual(contextWindow(p.root, "claude-opus-5-5", null, { session: "s-main", live }), { tokens: 1_000_000, source: "statusline" });
    assert.deepEqual(contextWindow(p.root, "claude-opus-5-5", null, { session: "a-subagent", live }), { tokens: 1_000_000, source: "statusline" }, "same model: same window");
    assert.equal(contextWindow(p.root, "claude-sonnet-5-5", null, { live }), null);
    p.write(".ai/long-run.yml", "context_window: 500000\n");
    assert.equal(contextWindow(p.root, "claude-opus-5-5", null, { session: "s-main", live }).source, "config");
  });

  it("past compactions are only a hint; this session's own compaction is a limit", async () => {
    const cw = await import("../scripts/context-window.mjs");
    const cache = { compactions: { "claude-opus-5-5": [221000, 454000, 739000], antigravity: [250000] }, windows: { "gpt-5": 272000 } };
    assert.deepEqual(cw.pastCompactions(cache, { model: "claude-opus-5-5" }), { min: 221000, max: 739000, n: 3 });
    assert.deepEqual(cw.pastCompactions(cache, { provider: "antigravity" }), { min: 250000, max: 250000, n: 1 });
    assert.equal(contextWindow(p.root, "claude-opus-5-5", null, { cache }), null, "history never becomes a window");
    assert.deepEqual(contextWindow(p.root, "gpt-5", null, { cache }), { tokens: 272000, source: "agent" });
    assert.deepEqual(contextWindow(p.root, "x", null, { peak: 290000, compactions: [{ trigger: "auto", pre: 290000 }] }), { tokens: 290000, source: "session" });
  });

  it("learn reads Claude compactions from the transcripts into the cache", async () => {
    const cw = await import("../scripts/context-window.mjs");
    const dir = path.join(claude.projectsBase(), "-proj");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "s.jsonl"), [msg("2026-11-28T10:01:00.000Z", "m1", 1, 240000, 1),
      JSON.stringify({ type: "system", subtype: "compact_boundary", timestamp: "2026-11-28T10:02:00.000Z", compactMetadata: { trigger: "auto", preTokens: 240301 } })].join("\n"));
    const r = cw.learn();
    assert.deepEqual(r.compactions["claude-opus-5-5"], [240000]);
    assert.ok(fs.existsSync(cw.cacheFile()));
  });

  it("install-statusline.sh installs ours, never replaces someone else's, and uninstalls", () => {
    assert.equal(p.run("install-statusline.sh").status, 0);
    const f = path.join(p.root, ".claude/settings.local.json");
    assert.match(JSON.parse(fs.readFileSync(f, "utf8")).statusLine.command, /statusline\.mjs/);
    assert.equal(p.run("install-statusline.sh", ["--uninstall"]).status, 0);
    assert.equal(JSON.parse(fs.readFileSync(f, "utf8")).statusLine, undefined);
    fs.writeFileSync(f, JSON.stringify({ statusLine: { type: "command", command: "my-line" } }));
    assert.equal(p.run("install-statusline.sh").status, 1);
    assert.equal(JSON.parse(fs.readFileSync(f, "utf8")).statusLine.command, "my-line");
  });
});
