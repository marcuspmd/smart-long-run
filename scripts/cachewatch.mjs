#!/usr/bin/env node
/**
 * Cold cache rebuilds: requests that wrote the whole context again instead of reading it from the prompt cache,
 * why (model switch, fast mode, effort change, compaction, idle past the TTL), and what that cost. Also the
 * relative price weights per model family that usage.mjs uses.
 *
 * Why: one cold request on a 200k context costs as much as dozens of warm ones (write 1.25×, or 2× with the
 * 1-hour cache, against a read of 0.025×–0.1×). Spec: docs/specs/token-economy.md; rules:
 * references/token-economy.md.
 *
 * Pure functions over the rows a provider's scan() returns: {ts, model, input, output, cache_write, cache_read,
 * cache_write_1h?, ttl?, effort?, speed?}. Node.js 18+, built-in modules only.
 */

/** Relative prices, each against the model's own input price. Checked 2026-12-04 (references/token-economy.md). */
const BASE = { input: 1, cache_write: 1.25, cache_write_1h: 2, cache_read: 0.1, output: 5 };
const FAMILIES = [
  [/fable/i, { cache_read: 0.025 }],
  [/(opus|sonnet)-5-5|(opus|sonnet)-5\.5/i, { cache_read: 0.05 }],
  [/gemini-4/i, { cache_write: 1, cache_write_1h: 1, cache_read: 0.05 }],
];

/** Weights for a model; `override` (usage.cost_weights.*) replaces a key for every model. */
export function weightsFor(model, override = {}) {
  const fam = FAMILIES.find(([re]) => re.test(String(model || "")));
  return { ...BASE, ...(fam ? fam[1] : {}), ...override };
}

export const MIN_CONTEXT = 20_000;
const TTL_MS = { "5m": 5 * 60_000, "1h": 60 * 60_000 };
const ctxOf = (r) => (r.input || 0) + (r.cache_write || 0) + (r.cache_read || 0);
const uncachedOf = (r) => (r.input || 0) + (r.cache_write || 0);
const known = (v) => v !== undefined && v !== null && v !== "" && v !== "?";
const fmtMin = (ms) => (ms >= 3600_000 ? `${(ms / 3600_000).toFixed(1).replace(/\.0$/, "")}h` : `${Math.round(ms / 60_000)}m`);

/**
 * One transcript's rows → {events: [{ts, model, cause, detail, context, rewritten, extra_cost}], nocache}.
 * `compactions`: [{ts}] or a function returning them (read only when there is a candidate).
 */
export function cacheEvents(rows, { compactions = [], minContext = MIN_CONTEXT, override = {} } = {}) {
  const reqs = rows.filter((r) => ctxOf(r) > 0).sort((a, b) => a.ts - b.ts);
  const events = [];
  const big = reqs.filter((r) => ctxOf(r) >= minContext);
  const nocache = big.length >= 2 && reqs.every((r) => !(r.cache_read > 0));
  if (nocache) return { events, nocache };
  let comps = null;
  const getComps = () => (comps ??= (typeof compactions === "function" ? compactions() : compactions) || []);
  let lastTtl = null;
  for (let i = 0; i < reqs.length; i++) {
    const r = reqs[i];
    const prev = reqs[i - 1];
    const prevTtl = lastTtl;
    if (known(r.ttl)) lastTtl = r.ttl;
    if (!prev) continue;
    const ctx = ctxOf(r);
    const uncached = uncachedOf(r);
    if (ctx < minContext || uncached < ctx * 0.5 || !(prev.cache_read > 0 || prev.cache_write > 0)) continue;
    let cause;
    let detail = "";
    if (known(prev.model) && known(r.model) && prev.model !== r.model) [cause, detail] = ["model switch", `${prev.model} → ${r.model}`];
    else if (known(prev.speed) && known(r.speed) && prev.speed !== r.speed) [cause, detail] = ["fast mode", `${prev.speed} → ${r.speed}`];
    else if (known(prev.effort) && known(r.effort) && prev.effort !== r.effort) [cause, detail] = ["effort change", `${prev.effort} → ${r.effort}`];
    else if (getComps().some((c) => c.ts > prev.ts && c.ts <= r.ts)) cause = "compaction";
    else {
      const ttl = known(prev.ttl) ? prev.ttl : prevTtl || "5m";
      const gap = r.ts - prev.ts;
      if (gap > (TTL_MS[ttl] || TTL_MS["5m"])) [cause, detail] = ["cache expired", `idle ${fmtMin(gap)} > TTL ${ttl}`];
      else cause = "unknown";
    }
    const w = weightsFor(r.model, override);
    const w1h = Math.min(r.cache_write_1h || 0, r.cache_write || 0);
    const w5m = (r.cache_write || 0) - w1h;
    const extra = w5m * (w.cache_write - w.cache_read) + w1h * (w.cache_write_1h - w.cache_read) + (r.input || 0) * (w.input - w.cache_read);
    events.push({ ts: r.ts, model: r.model, cause, detail, context: ctx, rewritten: uncached, extra_cost: Math.round(extra) });
  }
  return { events, nocache };
}

/** {count, rewritten, extra_cost, by_cause: {cause: {events, rewritten, extra_cost}}, worst: top 5 by extra cost} */
export function summarize(events) {
  const by = {};
  for (const e of events) {
    const b = (by[e.cause] ??= { events: 0, rewritten: 0, extra_cost: 0 });
    b.events++;
    b.rewritten += e.rewritten;
    b.extra_cost += e.extra_cost;
  }
  return {
    count: events.length,
    rewritten: events.reduce((s, e) => s + e.rewritten, 0),
    extra_cost: events.reduce((s, e) => s + e.extra_cost, 0),
    by_cause: by,
    worst: [...events].sort((a, b) => b.extra_cost - a.extra_cost).slice(0, 5),
  };
}

/** Causes the user (or agent) chose — worth a warning during a run. Expiry and compaction are reported only. */
export const AVOIDABLE = new Set(["model switch", "fast mode", "effort change"]);
