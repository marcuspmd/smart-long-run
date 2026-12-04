/** Relative cost weighs each model with its own prices (cache read 0.025×–0.1×, 1-hour writes 2×); config overrides. */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { weightsFor } from "../scripts/cachewatch.mjs";
import * as usage from "../scripts/usage.mjs";
import { assistant, at, minutes, project, user } from "./helpers.mjs";

describe("weightsFor", () => {
  it("reads each family's cache-read multiplier", () => {
    assert.equal(weightsFor("claude-opus-5-5").cache_read, 0.05);
    assert.equal(weightsFor("claude-sonnet-5-5").cache_read, 0.05);
    assert.equal(weightsFor("claude-fable-5-2").cache_read, 0.025);
    assert.equal(weightsFor("claude-haiku-5-5").cache_read, 0.1);
    assert.equal(weightsFor("claude-opus-4-8").cache_read, 0.1);
    assert.equal(weightsFor("gemini-4-neon").cache_read, 0.05);
    assert.equal(weightsFor("gemini-3.8-flash").cache_read, 0.1);
  });

  it("an unknown model keeps the old defaults; 1-hour writes cost 2×", () => {
    assert.deepEqual(weightsFor("flash"), { input: 1, cache_write: 1.25, cache_write_1h: 2, cache_read: 0.1, output: 5 });
  });

  it("an override replaces that key for every model", () => {
    assert.equal(weightsFor("claude-opus-5-5", { cache_read: 0.3 }).cache_read, 0.3);
    assert.equal(weightsFor("claude-opus-5-5", { cache_read: 0.3 }).output, 5);
  });
});

describe("relativeCost", () => {
  it("weighs each model with its own row and splits 5-minute and 1-hour writes", () => {
    const c = usage.relativeCost({
      "claude-opus-5-5": { input: 100, output: 10, cache_write: 1_000, cache_write_1h: 1_000, cache_read: 10_000 },
      flash: { input: 100, output: 10, cache_write: 1_000, cache_read: 10_000 },
    });
    const opus = 100 + 10 * 5 + 1_000 * 2 + 10_000 * 0.05;
    const flash = 100 + 10 * 5 + 1_000 * 1.25 + 10_000 * 0.1;
    assert.equal(c.total, Math.round(opus + flash));
    assert.equal(c.cache_read_pct, Math.round(((500 + 1000) / (opus + flash)) * 100));
  });

  let p;
  beforeEach(() => { p = project(); });
  afterEach(() => p.cleanup());

  it("usage.cost_weights in the config still overrides", () => {
    p.write(".ai/long-run.yml", "usage:\n  cost_weights:\n    cache_read: 0.5\n");
    p.writeState();
    p.writeTranscript("s1", [user(at(minutes(1))), assistant(at(minutes(2)), "a", { model: "claude-opus-5-5", i: 0, o: 0, cw: 0, cr: 1000 })]);
    p.register("s1");
    assert.equal(usage.measure(p.state).cost.total, 500);
  });
});
