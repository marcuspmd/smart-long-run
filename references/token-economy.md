# Token economy — what costs, what breaks the cache, how to see it

At the gate, show the `cache:` line that `env.mjs` prints (the main session's model, effort and fast mode): changing any of them during the run rebuilds the cache.

What a run spends is mostly **re-reading the context**: every request sends the whole conversation again. A
warm cache makes that cheap (Claude: 0.025×–0.1× the input price; Gemini: 90–95% off). A cold cache writes it
all again (Claude: 1.25×, or 2× with the 1-hour cache). So the biggest saving is **not losing the cache**, and
the next is a smaller fixed start (`footprint.mjs`). In a run: `usage.mjs` shows **Cache misses** (when, which
agent, why, extra cost), and `--check` warns about a model, effort or fast-mode change in the main session.

Checked 2026-12-04. Prices and rules change: open the source before quoting a number to the user.

## Sources

Anthropic / Claude Code

- [Prompt caching in Claude Code](https://code.claude.com/docs/en/prompt-caching.md): what invalidates the cache, its TTL, the settings, and `/usage` "Prompt cache (main)"
- [Manage costs effectively](https://code.claude.com/docs/en/costs.md): `/usage`, `/context`, effort, subagents, agent teams, MCP tool search, background token use
- [Maximizing the value of your Claude Code sessions](https://claude.com/resources/articles/maximizing-the-value-of-your-claude-code-sessions): working habits (`/clear`, `/rewind` vs `/compact`, quiet output, model and effort set up front)
- [API: prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching): prices per model, multipliers, minimum cacheable length, invalidation table

Google / Gemini

- [Gemini CLI: token caching](https://www.geminicli.com/docs/cli/token-caching): automatic with an API key or Vertex AI, **not with OAuth**
- [Gemini API: context caching](https://ai.google.dev/gemini-api/docs/caching): implicit and explicit caching, minimums, discounts, what breaks the prefix
- [Gemini API: thinking](https://ai.google.dev/gemini-api/docs/thinking): `thinking_level`, billed as output
- [Gemini CLI: commands](https://geminicli.com/docs/cli/commands): `/stats`, `/compress`, `/memory show`, `/chat debug`, `/tools desc`
- [Gemini CLI: settings](https://geminicli.com/docs/cli/settings): `model.compressionThreshold`, `tools.truncateToolOutputThreshold`
- [Gemini CLI: FAQ](https://www.geminicli.com/docs/resources/faq): why cached tokens may not appear in `/stats`

The Gemini CLI pages say it **was replaced by Antigravity CLI on 2026-06-18** (for unpaid and Google One users) and
is not tuned for Gemini 4 Argon.

## Claude Code

### What rebuilds the cache

| Change | Cache |
|---|---|
| Model switch: `/model`, `opusplan` toggling plan mode, a skill or command with `model:`, automatic fallback | **rebuilt**: each model has its own cache |
| Fast mode on | **rebuilt** (separate cache, at fast-mode rates); turning it off is free |
| `/effort` | kept on Opus/Sonnet/Haiku 5.5 and Fable 5.1+ with an API key or subscription; **rebuilt** on other models, on Bedrock, Google Cloud Agent Platform, a gateway, with `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS`, or under HIPAA |
| `/compact`, auto-compact | **rebuilt**: new conversation layer, and project context reloaded |
| Idle longer than the TTL | **expired** |
| MCP server added, or removed on purpose (`/mcp` off, deny rule on a bare tool name or `mcp__*`), with tools loaded upfront | **rebuilt**; with tool search (default) the tools are deferred and nothing is lost |
| Many images, or old ones dropped at the limit | reprocessed from the first affected message |
| Claude Code upgrade | the first conversation afterwards builds from the top |
| Resuming an old session | usually misses |

**Kept:** editing files or CLAUDE.md mid-session (CLAUDE.md is read at start; `/clear`, `/compact` or a restart
reloads it), permission mode (except `opusplan`), output style, skills and commands (unless their `model:`
applies), plugins' skills, commands, agents and hooks, `/rewind`, `/recap`, spawning a subagent.

### TTL

| Requests | TTL |
|---|---|
| Main session, subscription within plan usage | 1 hour |
| Main session, API key / usage credits / cloud provider | 5 minutes |
| Subagents, forks, teammates, compaction, titles | 5 minutes |

Settings `promptCacheTtl` / `subagentPromptCacheTtl` (`5m` | `1h`); env `CLAUDE_CODE_PROMPT_CACHE_TTL`,
`CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL`, `ENABLE_PROMPT_CACHING_1H=1`, `FORCE_PROMPT_CACHING_5M=1` (wins over all).
`DISABLE_PROMPT_CACHING[_HAIKU|_SONNET|_OPUS|_FABLE]=1` turns caching off: never do that in a run. Check what you
get: `cache_creation.ephemeral_1h_input_tokens` / `ephemeral_5m_input_tokens` in the transcript
(`footprint.mjs` prints it).

A 1-hour write costs 2× instead of 1.25×. It pays off when the gaps between requests are longer than 5 minutes but
shorter than an hour: waiting for a slow test suite, or a parallel wave whose subagents finish at different
times.

### Subagents

A subagent is a new conversation: its first request does not read the parent's cache, so it pays its own fixed
start, and its cache lasts 5 minutes. A **fork** inherits the parent's prefix and reads its cache. That is why
`budget-and-models.md` says not to delegate tiny things.

### Prices (per million tokens; multipliers of the model's input)

| Model | Input | Write 5m | Write 1h | Read | Output |
|---|---|---|---|---|---|
| Opus 5.5 | $4 | $5 | $8 | $0.20 (0.05×) | $20 |
| Sonnet 5.5 | $2 | $2.50 | $4 | $0.10 (0.05×) | $10 |
| Haiku 5.5 (≤100k prompt) | $0.10 | $0.125 | $0.20 | $0.01 (0.1×) | $0.50 |
| Opus 5 / 4.x | $5 | $6.25 | $10 | $0.50 (0.1×) | $25 |
| Sonnet 5 | $2 | $2.50 | $4 | $0.20 (0.1×) | $10 |

Fable 5.1+ reads at 0.025×. Minimum cacheable prompt: 512 tokens (5.x models), 1,024 (Opus 4.8, Sonnet 5,
Sonnet 4.6), more on older models. Thinking tokens bill as output. Prefix order: tools → system → messages.

### How to see it

- `/usage`: session cost, usage per model (input, output, cache read and write), and the **Prompt cache (main)**
  line (requests, % from cache, misses, warm/cold, and the likely cause of a miss). On a subscription it also shows
  usage by skill, subagent, plugin and MCP server, with tips such as trimming a CLAUDE.md.
- `/context`: what fills the window. Run it in a fresh session to see the fixed start.
- Statusline: `cost`, `current_usage.cache_creation_input_tokens` / `cache_read_input_tokens`.
- In a run: `usage.mjs` (Cache misses, Relative cost, Context), `footprint.mjs`.

## Gemini

### Caching

- **Implicit caching** is on for Gemini 2.5+ with no setup and no storage fee. It works on matching prefixes, best
  effort, for up to 24h. Cached input is 90% off (Gemini 3.x Flash, 3.1 Pro) or 95% off (Gemini 4). Minimum:
  4,096 tokens (Gemini 4, 3.x), 2,048 (2.5).
- **Explicit caching** (`cachedContents`, Gemini 3 and 2.5 only) guarantees the discount but has to be managed.
- **Gemini CLI caches only with an API key or Vertex AI.** OAuth (Google personal or enterprise login) has no
  cache, because the Code Assist API cannot create cached content. Every request is then full price, and
  `/stats` shows no cached tokens. `env.mjs` warns about it.

### What breaks the prefix

"The first token that differs between two requests breaks the cache for everything after it."

- Changing `thinking_level`: the whole prefix.
- Adding, removing or reordering non-deferred tools: system instruction and every turn.
- Changing the system instruction (a timestamp or session id in it counts): everything after it.
- Toggling JSON mode: everything; changing only the response schema: just before the last user turn.
- A model switch is not in Google's table, but the cache is per model. Count it as a rebuild.

### Thinking

`thinking_level` (minimal / low / medium / high / xhigh, depending on the model) is billed as output on the full
thought tokens, even when only a summary is shown. `max_output_tokens` includes thinking. Lower the level rather
than cutting the output.

### Gemini CLI controls

| Setting / command | Effect |
|---|---|
| `/stats model` | tokens and quota; cached savings when caching works |
| `/compress` | replaces the context with a summary |
| `/memory show` | the full GEMINI.md text sent with every request |
| `/chat debug` | the last request as JSON |
| `/tools desc` | the tool descriptions the model receives |
| `model.compressionThreshold` (0.5) | context fraction at which it compresses |
| `tools.truncateToolOutputThreshold` (40000) | characters kept from a long tool output |
| `general.plan.modelRouting` (true) | Pro for planning, Flash for implementation, so each switch is a new cache |
| `ui.footer.hideContextPercentage` (true) | set it to false to see the context in use |

Usage fields: `usageMetadata.cachedContentTokenCount`, `thoughtsTokenCount` (generateContent),
`usage.total_cached_tokens`, `total_thought_tokens` (Interactions API). Gemini CLI transcripts store `cached` and
`thoughts` (`providers/gemini.mjs`).

## Rules for a run

1. **Set the model, effort and fast mode before the gate, and do not change them during the run.** For a cheaper
   piece, use a subagent with its model (`models.<class>`), not `/model` in the main session. The gate names the
   current values, and the prompt hook and `--check` warn when they change.
2. **Start in a fresh session** (`/clear`): conversation from before the run is carried into every request.
3. **Keep parallel waves short and even.** A subagent's cache lasts 5 minutes, so one that waits on a slow
   command re-writes its context. Sessions paid by API key with long waits benefit from
   `ENABLE_PROMPT_CACHING_1H=1`.
4. **Use `/rewind` rather than `/compact` to drop a wrong path.** Rewinding costs nothing. Compacting reads the whole
   conversation and rebuilds the cache.
5. **Keep long output out of the context**: `quiet.mjs`, `tail`, a subagent.
6. **Trim the fixed start**: a big CLAUDE.md / GEMINI.md, unused MCP servers and plugins (`footprint.mjs`).
7. **Gemini CLI: use an API key or Vertex AI**, not OAuth. Do not change `thinking_level` or the tool set mid-run.
8. **Lower effort or thinking for mechanical work** in subagents. Thinking is billed as output, at about 5× input.
