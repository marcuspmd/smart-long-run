# Spec — where the tokens go, and why the cache was lost

Status: implemented (2026-12-04)

## Why

`usage.mjs` counts tokens and `footprint.mjs` shows what every request carries before any work, but neither says
**why a cache was rebuilt** or what that cost. A rebuilt cache means the whole context is written again at
1.25× input (2× with the 1-hour cache) instead of read at 0.1× or less, so one cold request on a 200k context
costs as much as dozens of warm ones. These things rebuild the cache: a model switch (`/model`, `opusplan`, a
skill's `model:`, fallback), fast mode, an effort change on most models and providers, a compaction, and an idle
gap longer than the TTL. The weights were also one set for every model (read 0.1×). Opus and Sonnet 5.5 read at
0.05× and Fable 5.1+ at 0.025×.

Sources and the full rules: `references/token-economy.md`.

## 1. Each request records how it was made

`providers/claude.mjs scan()` also keeps `effort`, `speed`, `ttl` (`1h` | `5m` | null, from
`usage.cache_creation.ephemeral_*`), `cache_write_1h` and `thinking` (`output_tokens_details.thinking_tokens`).
Every one is optional: older transcripts read as before. Gemini CLI and Antigravity rows keep `model` only.

## 2. Cold rebuilds — `scripts/cachewatch.mjs`

`cacheEvents(rows, {compactions})` is pure and runs over one transcript (the main session or one subagent):

- context = input + cache write + cache read; uncached = input + cache write.
- An event is a request with context ≥ `minContext` (20k) and uncached ≥ 50% of it, when the request before it
  in the same transcript was cached (cache read > 0). The first request of a transcript is never an event: its
  cache belongs to another session or none. A transcript where no request is ever cached is "no cache" (one
  flag, not one event per request). Gemini CLI with OAuth works this way.
- Cause, first that applies, comparing with the previous request: `model switch` (model differs) → `fast mode`
  (speed differs) → `effort change` (effort differs) → `compaction` (a compact_boundary between the two) →
  `cache expired` (gap > TTL of the previous write: 1h or 5m, unknown = 5m) → `unknown`.
- Extra cost of an event, in the row model's input-token equivalents: `cache_write × (w_write − w_read) +
  input × (1 − w_read)`, where `w_write` is the 1h weight for 1-hour writes.

`summarize(events)` → count, per cause (events, tokens re-written, extra cost), the worst five.

## 3. In the usage report

- `measure()` runs `cacheEvents` on every transcript it reads (rows already de-duplicated). It reads compactions
  only when there is a candidate. Adds `cache` to the result: `{events, summary, nocache}`.
- `--markdown` / human: a **Cache misses** line when there is at least one event. It gives the counts per
  cause, the tokens re-written and the extra cost, then the worst ones with time, agent and cause.
- `--check`: an event in the **main session** caused by `model switch`, `fast mode` or `effort change` becomes a
  WARNING, shown once, through the existing warning dedupe. An expired cache or a compaction is not a mistake to
  warn about. They show up in the report only.

## 4. Weights per model

`COST_WEIGHTS` is a table per model family, relative to that model's own input price:

| family | cache write 5m | cache write 1h | cache read | output |
|---|---|---|---|---|
| Opus 5.5, Sonnet 5.5 | 1.25 | 2 | 0.05 | 5 |
| Fable 5.1+ | 1.25 | 2 | 0.025 | 5 |
| Haiku 5.5, Opus/Sonnet 5 and 4.x, Haiku 4.5 | 1.25 | 2 | 0.1 | 5 |
| Gemini 4 | 1 | 1 | 0.05 | 5 |
| Gemini (other), unknown | 1.25 | 2 | 0.1 | 5 |

`relativeCost(byModel)` weighs each model with its own row, splitting writes into 5m and 1h. Any key set in
`usage.cost_weights.*` (now also `cache_write_1h`) overrides that key for every model, as before. The total
still adds input-token equivalents of different models. It says where the cost is, not a bill.

## 5. Guardrails

- **Prompt hook** (Claude Code, UserPromptSubmit): for a session attached to a run `IN_PROGRESS`, it looks in
  the transcript for `/model`, `/effort` and `/fast` written after the run started ("Set model to …", "Set
  effort level to …"). For each one not yet reported it adds context once: what changed, that the next request
  re-reads the whole context (~N tokens, the last request's context), and how to undo it. It never blocks.
- **Gate** (SKILL.md phase 1): the gate summary names the session's model, effort and fast mode, with the rule
  "set them now; changing them during the run rebuilds the cache".
- **env.mjs**: Gemini CLI with OAuth (`security.auth.selectedType` `oauth-personal` / `login_with_google`) →
  a warning that this auth has no prompt cache, and that an API key or Vertex AI enables it.
- **footprint.mjs** (Claude Code): one line with the cache TTL that the last request used, plus the cache
  settings that are set (`promptCacheTtl`, `subagentPromptCacheTtl`, `ENABLE_PROMPT_CACHING_1H`,
  `FORCE_PROMPT_CACHING_5M`, `DISABLE_PROMPT_CACHING*`).

## Not done

- Effort changes that keep the cache (5.5 models with an API key or subscription) leave no event, because no
  rebuild happens. The hook still mentions them, saying the cache may survive.
- Gemini CLI and Antigravity transcripts have no effort/thinking level or speed: only model switch, idle gap
  and compaction apply there.
