/** Cold cache rebuilds: when the whole context was written again instead of read, why, and what it cost. */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { cacheEvents, summarize } from "../scripts/cachewatch.mjs";
import * as claude from "../scripts/providers/claude.mjs";
import * as usage from "../scripts/usage.mjs";
import { at, minutes, project, user } from "./helpers.mjs";

const T = (min) => at(minutes(min)).getTime();
/** A warm request (most of the context read from cache) and a cold one (most of it written again). */
const warm = (min, extra = {}) => ({ ts: T(min), model: "claude-opus-5-5", input: 10, output: 100, cache_write: 2_000, cache_read: 100_000, ttl: "5m", ...extra });
const cold = (min, extra = {}) => ({ ts: T(min), model: "claude-opus-5-5", input: 10, output: 100, cache_write: 100_000, cache_read: 0, ttl: "5m", ...extra });

describe("cacheEvents", () => {
  it("the first request of a transcript is never an event: its cache belongs to another session", () => {
    const { events, nocache } = cacheEvents([cold(0), warm(1)]);
    assert.deepEqual(events, []);
    assert.equal(nocache, false);
  });

  it("a model switch is named, with both models", () => {
    const { events } = cacheEvents([warm(0), warm(1), cold(2, { model: "claude-sonnet-5-5" })]);
    assert.equal(events.length, 1);
    assert.equal(events[0].cause, "model switch");
    assert.equal(events[0].detail, "claude-opus-5-5 → claude-sonnet-5-5");
    assert.equal(events[0].rewritten, 100_010);
  });

  it("fast mode and effort changes are named, in that order after a model switch", () => {
    assert.equal(cacheEvents([warm(0, { speed: "standard" }), cold(1, { speed: "fast" })]).events[0].cause, "fast mode");
    assert.equal(cacheEvents([warm(0, { effort: "medium" }), cold(1, { effort: "high" })]).events[0].cause, "effort change");
    const both = cacheEvents([warm(0, { effort: "medium" }), cold(1, { effort: "high", model: "claude-sonnet-5-5" })]);
    assert.equal(both.events[0].cause, "model switch");
  });

  it("a compaction between the two requests", () => {
    const { events } = cacheEvents([warm(0), cold(2)], { compactions: [{ ts: T(1) }] });
    assert.equal(events[0].cause, "compaction");
  });

  it("an idle gap longer than the TTL of the previous write expires the cache; under it, the cause is unknown", () => {
    assert.match(cacheEvents([warm(0), cold(6)]).events[0].cause, /^cache expired/);
    assert.match(cacheEvents([warm(0), cold(6)]).events[0].detail, /idle 6m > TTL 5m/);
    // 1-hour cache: a 10-minute gap does not expire it
    assert.equal(cacheEvents([warm(0, { ttl: "1h" }), cold(10, { ttl: "1h" })]).events[0].cause, "unknown");
    // TTL unknown counts as 5 minutes
    assert.match(cacheEvents([warm(0, { ttl: null }), cold(7, { ttl: null })]).events[0].cause, /^cache expired/);
  });

  it("small contexts and warm requests are not events", () => {
    const small = { ...cold(1), cache_write: 5_000 };
    assert.deepEqual(cacheEvents([warm(0), small]).events, []);
    assert.deepEqual(cacheEvents([warm(0), warm(1), warm(2)]).events, []);
  });

  it("a transcript where nothing is ever cached is one 'no cache' flag, not one event per request", () => {
    const g = (min) => ({ ts: T(min), model: "gemini-3.8-flash", input: 80_000, output: 50, cache_write: 0, cache_read: 0 });
    const { events, nocache } = cacheEvents([g(0), g(1), g(2)]);
    assert.deepEqual(events, []);
    assert.equal(nocache, true);
  });

  it("uncached input counts like a cache write (Gemini, Antigravity: no cache writes in the transcript)", () => {
    const g = (min, cr) => ({ ts: T(min), model: "gemini-3.8-flash", input: 90_000 - cr, output: 50, cache_write: 0, cache_read: cr });
    const { events } = cacheEvents([g(0, 80_000), g(1, 80_000), { ...g(2, 0), model: "gemini-3.6-flash" }]);
    assert.equal(events[0].cause, "model switch");
  });

  it("the extra cost uses the model's own weights, and the 1-hour write weight for 1-hour writes", () => {
    const [e] = cacheEvents([warm(0), cold(1, { model: "claude-sonnet-5-5" })]).events;
    // sonnet 5.5: write 1.25, read 0.05 → 100000 × 1.2 + 10 × 0.95
    assert.equal(e.extra_cost, Math.round(100_000 * 1.2 + 10 * 0.95));
    const [h] = cacheEvents([warm(0, { ttl: "1h" }), cold(1, { model: "claude-sonnet-5-5", ttl: "1h", cache_write_1h: 100_000 })]).events;
    assert.equal(h.extra_cost, Math.round(100_000 * (2 - 0.05) + 10 * 0.95));
  });
});

describe("summarize", () => {
  it("counts per cause, tokens re-written, extra cost and the worst five", () => {
    const evs = [
      { ts: 1, cause: "model switch", rewritten: 100, extra_cost: 120 },
      { ts: 2, cause: "cache expired", rewritten: 300, extra_cost: 360 },
      { ts: 3, cause: "model switch", rewritten: 50, extra_cost: 60 },
    ];
    const s = summarize(evs);
    assert.equal(s.count, 3);
    assert.deepEqual(s.by_cause["model switch"], { events: 2, rewritten: 150, extra_cost: 180 });
    assert.equal(s.rewritten, 450);
    assert.equal(s.extra_cost, 540);
    assert.deepEqual(s.worst.map((e) => e.ts), [2, 1, 3]);
  });
});

describe("Claude transcripts", () => {
  let p;
  beforeEach(() => { p = project(); });
  afterEach(() => p.cleanup());

  const iso = (d) => d.toISOString();
  const req = (min, id, { model = "claude-opus-5-5", cw = 2_000, cr = 100_000, effort = "medium", speed = "standard", ttl = "1h" } = {}) => ({
    type: "assistant", timestamp: iso(at(minutes(min))),
    message: { id, model, role: "assistant", content: [{ type: "text", text: "x" }],
      usage: { input_tokens: 10, output_tokens: 100, cache_creation_input_tokens: cw, cache_read_input_tokens: cr,
        cache_creation: ttl === "1h" ? { ephemeral_1h_input_tokens: cw, ephemeral_5m_input_tokens: 0 } : { ephemeral_1h_input_tokens: 0, ephemeral_5m_input_tokens: cw },
        output_tokens_details: { thinking_tokens: 40 }, speed, service_tier: "standard" } },
    effort });

  it("scan keeps effort, speed, TTL, 1-hour writes and thinking per request", () => {
    const f = p.writeTranscript("s1", [user(at(minutes(0))), req(1, "a")]);
    const [r] = claude.scan(f).rows;
    assert.equal(r.ttl, "1h");
    assert.equal(r.cache_write_1h, 2_000);
    assert.equal(r.thinking, 40);
    assert.equal(r.speed, "standard");
  });

  it("usage reports the misses, and --check warns about a model switch in the main session once", async () => {
    p.writeState();
    p.writeTranscript("s1", [user(at(minutes(0))), req(1, "a"), req(2, "b"),
      req(3, "c", { model: "claude-sonnet-5-5", cw: 101_000, cr: 0 }),
      req(4, "d", { model: "claude-sonnet-5-5" })]);
    p.register("s1");
    const r = usage.measure(p.state);
    assert.equal(r.cache.summary.count, 1);
    assert.equal(r.cache.events[0].agent, "main");
    assert.match(usage.markdown(r), /\*\*Cache misses:\*\* 1 rebuild[^\n]*model switch 1/);
    assert.match(usage.human(r), /Cache misses: 1 rebuild/);
    const first = await usage.budgetCheck(p.state, { session: { id: "s1" } });
    assert.ok(first.some((l) => /^WARNING: cache rebuilt in the main session[^\n]*model switch \(claude-opus-5-5 → claude-sonnet-5-5\)/.test(l)), first.join("\n"));
    const again = await usage.budgetCheck(p.state, { session: { id: "s1" } });
    assert.ok(!again.some((l) => /^WARNING: cache rebuilt/.test(l)), "shown once");
  });

  it("an expired cache is in the report but is not a --check warning", async () => {
    p.writeState();
    p.writeTranscript("s1", [user(at(minutes(0))), req(1, "a", { ttl: "5m" }), req(20, "b", { ttl: "5m", cw: 101_000, cr: 0 })]);
    p.register("s1");
    assert.match(usage.markdown(usage.measure(p.state)), /cache expired 1/);
    const out = await usage.budgetCheck(p.state, { session: { id: "s1" } });
    assert.ok(!out.some((l) => /cache rebuilt/.test(l)));
  });
});
