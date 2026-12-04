/** env.mjs: what the gate names about the prompt cache — the session's model/effort/TTL, and Gemini CLI OAuth (no cache). */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import * as env from "../scripts/env.mjs";
import { at, minutes, project, user } from "./helpers.mjs";

let p;
beforeEach(() => { p = project(); });
afterEach(() => p.cleanup());

const SID = "11111111-2222-3333-4444-555555555555";
const req = (min, id) => ({ type: "assistant", timestamp: at(minutes(min)).toISOString(), effort: "high",
  message: { id, model: "claude-opus-5-5", role: "assistant", content: [{ type: "text", text: "x" }],
    usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 100, cache_read_input_tokens: 0, speed: "standard",
      cache_creation: { ephemeral_1h_input_tokens: 100, ephemeral_5m_input_tokens: 0 } } } });

describe("env.mjs — prompt cache", () => {
  it("Claude Code: names the session's model, effort, speed and cache TTL, with the rule", () => {
    p.writeTranscript(SID, [user(at(minutes(0))), req(1, "a")]);
    const info = env.describe(p.root, { LONGRUN_ENV: "claude-code", CLAUDE_CODE_SESSION_ID: SID });
    assert.match(info.cache, /claude-opus-5-5 · effort high · speed standard · cache TTL 1h/);
    assert.match(info.cache, /do not change them during the run/);
    assert.match(env.human(info), /^cache:\s+/m);
  });

  it("Claude Code without a readable session: the rule alone", () => {
    const info = env.describe(p.root, { LONGRUN_ENV: "claude-code" });
    assert.match(info.cache, /^set model, effort and fast mode before the gate/);
  });

  it("Gemini CLI with OAuth: a warning that it has no prompt cache", () => {
    p.write(".gemini/settings.json", JSON.stringify({ security: { auth: { selectedType: "oauth-personal" } } }));
    const info = env.describe(p.root, { LONGRUN_ENV: "gemini-cli" });
    assert.ok(info.warnings.some((w) => /OAuth.*no prompt cache.*API key or Vertex AI/.test(w)), info.warnings.join("\n"));
  });

  it("Gemini CLI with an API key: no warning", () => {
    p.write(".gemini/settings.json", JSON.stringify({ security: { auth: { selectedType: "gemini-api-key" } } }));
    const info = env.describe(p.root, { LONGRUN_ENV: "gemini-cli" });
    assert.ok(!info.warnings.some((w) => /OAuth/.test(w)));
  });
});

describe("footprint — prompt cache", () => {
  it("reads the cache settings from the settings files and the environment, and flags caching off", async () => {
    const { cacheInfo, render } = await import("../scripts/footprint.mjs");
    const c = cacheInfo([{ promptCacheTtl: "1h", env: { FORCE_PROMPT_CACHING_5M: "1" } }, { model: "x" }],
      { DISABLE_PROMPT_CACHING_OPUS: "1", PATH: "/bin" }, { ttl: "5m", model: "claude-opus-5-5", effort: "high" });
    assert.deepEqual(c.settings, { promptCacheTtl: "1h", FORCE_PROMPT_CACHING_5M: "1", DISABLE_PROMPT_CACHING_OPUS: "1" });
    assert.equal(c.off, true);
    const inv = { env: "claude-code", label: "Claude Code", available: true, total: 1, categories: [], memory: [], skills: [], plugins: [], mcp: [], mcpjson: [], disabledMcpjson: [], used: {}, measured: [], cache: c };
    const text = render([inv], "/proj");
    assert.match(text, /Prompt cache: last request wrote with TTL 5m \(claude-opus-5-5, effort high\) · settings: promptCacheTtl=1h/);
    assert.match(text, /caching is OFF/);
  });
});
