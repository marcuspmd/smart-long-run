/** footprint.mjs: what every request carries before any work, per agent, and how to turn off what is unused. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { claudeInventory, codexInventory, disable, parseContext, render, sections, tok, tomlDisable, tomlTables, usedIn } from "../scripts/footprint.mjs";
import { FOOTPRINT_RE, footprintReply } from "../scripts/prompt-hook.mjs";
import { project } from "./helpers.mjs";

// the shape `claude -p /context` prints (2.1.333), trimmed
const CONTEXT = `## Context Usage

**Model:** claude-opus-5-5
**Tokens:** 56.3k / 1m (6%)

### Estimated usage by category

| Category | Tokens | Percentage |
|----------|--------|------------|
| System prompt | 2.8k | 0.3% |
| MCP tools (deferred) | 10.6k | 1.1% |
| Memory files | 40.1k | 4.0% |
| Skills | 9.9k | 1.0% |
| Free space | 908.1k | 90.8% |

### MCP Tools

| Tool | Server | Tokens |
|------|--------|--------|
| mcp__fusion-360__fusion_mcp_read | fusion-360 | 2.7k |
| mcp__fusion-360__fusion_mcp_execute | fusion-360 | 3k |
| mcp__plugin_1password_1password__list_secrets | plugin_1password_1password | 186 |

### Memory Files

| Type | Path | Tokens |
|------|------|--------|
| Project | PROJECT/CLAUDE.md | 38.7k |

### Skills

| Skill | Source | Tokens |
|-------|--------|--------|
| postman:api-testing | Plugin (postman) | ~120 |
| postman:flows | Plugin (postman) | < 20 |
| superpowers:brainstorming | Plugin (superpowers) | ~80 |
| run-migrations | Project | ~80 |
`;

let p;
beforeEach(() => {
  p = project();
});
afterEach(() => p.cleanup());

describe("footprint parsing", () => {
  it("reads /context's tables: categories (deferred flagged), MCP tools, memory files, skills", () => {
    assert.deepEqual([tok("38.7k"), tok("< 20"), tok("~310"), tok("659"), tok("1.2M")], [38700, 10, 310, 659, 1200000]);
    const c = parseContext(CONTEXT);
    assert.equal(c.total, 56300);
    assert.deepEqual(c.categories.find((x) => /deferred/.test(x.name)), { name: "MCP tools (deferred)", tokens: 10600, deferred: true });
    assert.deepEqual(c.mcp.map((x) => x.server), ["fusion-360", "fusion-360", "plugin_1password_1password"]);
    assert.deepEqual(c.memory, [{ type: "Project", path: "PROJECT/CLAUDE.md", tokens: 38700 }]);
    assert.deepEqual(c.skills.map((s) => [s.name, s.source, s.tokens]), [["postman:api-testing", "Plugin (postman)", 120], ["postman:flows", "Plugin (postman)", 10], ["superpowers:brainstorming", "Plugin (superpowers)", 80], ["run-migrations", "Project", 80]]);
  });

  it("an instruction file's biggest sections, to move out of the always-loaded file", () => {
    const s = sections(`# Project\nintro\n## Decisions\n${"x".repeat(4000)}\n## Folders\n${"y".repeat(400)}\n`);
    assert.deepEqual(s.map((x) => x.heading), ["Decisions", "Folders", "Project"]);
    assert.ok(s[0].tokens > 990 && s[0].tokens < 1010);
  });

  it("'used here' comes from tool calls, never from a tool listing", () => {
    const f = path.join(p.tmp, "t.jsonl");
    fs.writeFileSync(f, [
      JSON.stringify({ message: { content: [{ type: "tool_use", id: "toolu_1", name: "mcp__claude_ai_Atlassian_MCP__getJiraIssue", input: {} }] } }),
      JSON.stringify({ message: { content: [{ type: "tool_use", id: "toolu_2", name: "Skill", input: { skill: "postman:api-testing" } }] } }),
      JSON.stringify({ attachment: { type: "x", list: [{ name: "mcp__fusion-360__fusion_mcp_read", server_name: "fusion-360" }] } }),
      "<command-name>/long-run</command-name>",
    ].join("\n"));
    const u = usedIn([f]);
    assert.deepEqual([...u.mcp], ["claude_ai_Atlassian_MCP"]);
    assert.deepEqual([...u.skills].sort(), ["long-run", "postman:api-testing"]);
  });
});

describe("footprint inventories", () => {
  it("Claude Code: plugins with their skills' cost, unused ones get a per-project disable command; free ones none", () => {
    fs.mkdirSync(path.join(p.home, ".claude"), { recursive: true });
    fs.writeFileSync(path.join(p.home, ".claude", "settings.json"), JSON.stringify({ enabledPlugins: {
      "postman@official": true, "superpowers@official": true, "clangd-lsp@official": true, "off@x": false } }));
    const md = CONTEXT.replace("PROJECT", p.root);
    fs.writeFileSync(path.join(p.root, "CLAUDE.md"), `# P\n## Decisões já fechadas\n${"d".repeat(8000)}\n`);
    const inv = claudeInventory(p.root, { context: () => ({ md, spent: 0 }) });
    assert.deepEqual(inv.plugins.map((x) => [x.id, x.tokens]), [["postman@official", 130], ["superpowers@official", 80], ["clangd-lsp@official", 0]]);
    const text = render([inv], p.root, "pt");
    assert.match(text, /postman@official \(2 skills\) — não usado aqui\n\s+desativar neste projeto: node .*footprint\.mjs disable claude-code plugin postman@official/);
    assert.match(text, /clangd-lsp@official — não usado aqui · não ocupa contexto\n(?!\s+desativar)/);
    assert.match(text, /Desativar neste projeto todos os plugins não usados acima:\n\s+node .*disable claude-code plugin postman@official superpowers@official/);
    assert.match(text, /fusion-360 \(2 ferramentas\) — não usado aqui · só se as ferramentas forem carregadas \(sob demanda\)\n\s+desativar neste projeto: \/mcp → fusion-360 → Disable/);
    assert.match(text, /plugin_1password_1password[^\n]*\n\s+vem de um plugin — desative o plugin: 1password/);
    assert.match(text, /maiores seções: "Decisões já fechadas"/);
  });

  it("Codex: plugins and MCP servers from the global and the project config, AGENTS.md over the 32 KiB cap", () => {
    fs.mkdirSync(path.join(p.home, ".codex"), { recursive: true });
    fs.writeFileSync(path.join(p.home, ".codex", "config.toml"),
      '[plugins."pdf@runtime"]\nenabled = true\n[plugins."docs@runtime"]\nenabled = true\n[mcp_servers.chrome]\ncommand = "x"\n');
    fs.mkdirSync(path.join(p.root, ".codex"), { recursive: true });
    fs.writeFileSync(path.join(p.root, ".codex", "config.toml"), '[plugins."docs@runtime"]\nenabled = false\n');
    fs.writeFileSync(path.join(p.root, "AGENTS.md"), `# A\n${"a".repeat(40000)}\n`);
    const inv = codexInventory(p.root, { home: p.home });
    assert.deepEqual(inv.plugins, [{ name: "pdf@runtime", on: true }, { name: "docs@runtime", on: false }]);
    assert.deepEqual(inv.mcp, [{ name: "chrome", on: true }]);
    const text = render([inv], p.root, "en");
    assert.match(text, /over the 32 KiB AGENTS\.md cap/);
    assert.match(text, /pdf@runtime — not used here\n\s+disable for this project: node .*disable codex plugin pdf@runtime/);
    assert.doesNotMatch(text, /docs@runtime/, "already off in the project");
    assert.match(text, /Codex reads \.codex\/config\.toml only in trusted projects/);
  });
});

describe("footprint disable", () => {
  it("Claude Code: settings.local.json of this project, keeping what is there", () => {
    fs.mkdirSync(path.join(p.root, ".claude"), { recursive: true });
    fs.writeFileSync(path.join(p.root, ".claude", "settings.local.json"), JSON.stringify({ permissions: { allow: ["Bash(ls)"] } }));
    assert.ok(disable("claude-code", "plugin", "postman@official", p.root).ok);
    assert.ok(disable("claude-code", "mcpjson", "langfuse", p.root).ok);
    const o = JSON.parse(fs.readFileSync(path.join(p.root, ".claude", "settings.local.json"), "utf8"));
    assert.deepEqual(o, { permissions: { allow: ["Bash(ls)"] }, enabledPlugins: { "postman@official": false }, disabledMcpjsonServers: ["langfuse"] });
  });

  it("Codex: .codex/config.toml of this project — an existing table is flipped, a missing one added", () => {
    assert.equal(tomlDisable('[plugins."a@b"]\nenabled = true\n', 'plugins."a@b"'), '[plugins."a@b"]\nenabled = false\n');
    assert.equal(tomlDisable('[mcp_servers.x]\ncommand = "y"', "mcp_servers.x"), '[mcp_servers.x]\nenabled = false\ncommand = "y"');
    assert.ok(disable("codex", "plugin", "pdf@runtime", p.root).ok);
    assert.ok(disable("codex", "mcp", "chrome", p.root).ok);
    assert.ok(disable("codex", "skill", "slides", p.root).ok);
    const text = fs.readFileSync(path.join(p.root, ".codex", "config.toml"), "utf8");
    assert.deepEqual(tomlTables(text).map((t) => [t.name, t.enabled]), [['plugins."pdf@runtime"', false], ["mcp_servers.chrome", false]]);
    assert.match(text, /\[\[skills\.config\]\]\nname = "slides"\nenabled = false/);
  });

  it("Antigravity: the agy command (global), and its failure is reported", () => {
    const calls = [];
    const ok = disable("antigravity", "plugin", "x", p.root, { run: (c, a) => (calls.push([c, ...a]), { status: 0 }) });
    assert.deepEqual(calls, [["agy", "plugin", "disable", "x"]]);
    assert.match(ok.did, /global/);
    const bad = disable("antigravity", "mcp", "y", p.root, { run: () => ({ status: 1, stderr: "no such server" }) });
    assert.equal(bad.ok, false);
    assert.match(bad.did, /failed: no such server/);
  });
});

describe("footprint command in the prompt hook", () => {
  it("/smart-long-run footprint is answered by the hook, the model never sees it", async () => {
    for (const ok of ["/smart-long-run footprint", "/long-run-footprint", " /long-run footprint "]) assert.ok(FOOTPRINT_RE.test(ok), ok);
    assert.ok(!FOOTPRINT_RE.test("/smart-long-run footprint and disable postman"));
    const r = await footprintReply({ session_id: "s", cwd: p.root, prompt: "/long-run-footprint" }, {}, "claude-code", async () => "REPORT");
    assert.deepEqual(r, { decision: "block", reason: "REPORT" });
    assert.equal(await footprintReply({ session_id: "s", cwd: p.root, prompt: "oi" }, {}, "claude-code", async () => "x"), null);
  });
});
