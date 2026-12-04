#!/usr/bin/env node
/**
 * What every request of every agent carries before any work — and how to turn off, for this project, what the
 * project does not use. Claude Code, Codex and Antigravity.
 *
 * Why: each request re-reads the whole context. In billing-e2e-realistic (gia) the main session started at 92k
 * and its subagents at 77k before doing anything — 64% of all the context the run read. Most of it was one
 * 38.7k CLAUDE.md and a 257-skill listing, not the work.
 *
 * Sources, per agent:
 *   measured   the first request of this project's recent sessions (transcripts) — the real number
 *   Claude     `claude -p /context` (a local command: no model call, no tokens) + settings + this project's transcripts
 *   Codex      ~/.codex/config.toml and the project's .codex/config.toml, AGENTS.md chain, skill folders
 *   Antigravity ~/.gemini/antigravity/mcp_config.json, `agy plugin list --json`, GEMINI.md / AGENTS.md, skill folders
 * "used here" = named in the transcripts of this project's recent sessions (MCP tool calls, skills, slash commands).
 *
 * Usage:
 *   node footprint.mjs [dir] [--env claude-code|codex|antigravity] [--json]
 *   node footprint.mjs disable claude-code plugin <name@marketplace…>  → <root>/.claude/settings.local.json (this project only)
 *   node footprint.mjs disable claude-code mcpjson <server…>           → <root>/.claude/settings.local.json (a .mcp.json server)
 *   node footprint.mjs disable codex plugin|mcp|skill <name…>          → <root>/.codex/config.toml (trusted projects only)
 *   node footprint.mjs disable antigravity plugin|mcp <name…>          → runs `agy plugin|mcp disable <name>` (global: no project scope)
 *   <root> = the git root of the current directory, or of `--dir <project>`. Claude Code MCP servers (user scope,
 *   claude.ai connectors) are switched per project in `/mcp` — the report names them.
 * Node.js 18+, built-in modules only.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { get as cfgGet, resolvePath } from "./config_get.mjs";
import { isFile, isMain, readText } from "./lib.mjs";
import { providerOf } from "./providers/index.mjs";
import { projectsBase } from "./providers/claude.mjs";
import { loadMeta } from "./session.mjs";
import { findAllStateDirs } from "./statedir.mjs";

const HOME = () => os.homedir();
const exists = (p) => {
  try {
    fs.accessSync(p);
    return true;
  } catch {
    return false;
  }
};
const ls = (d) => {
  try {
    return fs.readdirSync(d);
  } catch {
    return [];
  }
};
const readJson = (f) => {
  try {
    return JSON.parse(readText(f));
  } catch {
    return null;
  }
};
const approx = (bytes) => Math.round(bytes / 4); // ~4 bytes per token for English/Portuguese prose and code
const k = (n) => (n == null ? "?" : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

/** The git root (or the dir) — the project the agents see. */
export function projectRootOf(dir) {
  let p = resolvePath(dir);
  for (let cur = p; ; cur = path.dirname(cur)) {
    if (exists(path.join(cur, ".git"))) return cur;
    if (path.dirname(cur) === cur) return p;
  }
}

/** "38.7k" → 38700 · "< 20" → 10 · "~310" → 310 · "659" → 659 · "1.2M" → 1200000 */
export function tok(s) {
  const t = String(s ?? "").trim();
  if (/^<\s*\d+/.test(t)) return Math.round(parseInt(t.replace(/\D/g, ""), 10) / 2);
  const m = t.replace(/^~/, "").match(/^([\d.]+)\s*([kKmM])?/);
  if (!m) return 0;
  return Math.round(parseFloat(m[1]) * ({ k: 1e3, m: 1e6 }[(m[2] || "").toLowerCase()] || 1));
}

/** The markdown tables of Claude Code's `/context` → {total, categories, mcp, agents, memory, skills}. */
export function parseContext(md) {
  const out = { total: null, categories: [], mcp: [], agents: [], memory: [], skills: [] };
  const tm = md.match(/\*\*Tokens:\*\*\s*([\d.]+[kKmM]?)/);
  if (tm) out.total = tok(tm[1]);
  let sec = "";
  for (const line of md.split("\n")) {
    const h = line.match(/^###\s+(.*)/);
    if (h) {
      sec = h[1].toLowerCase();
      continue;
    }
    if (!line.startsWith("|") || /^\|\s*-+/.test(line)) continue;
    const c = line.split("|").slice(1, -1).map((x) => x.trim());
    if (/^(category|tool|agent type|type|skill)$/i.test(c[0])) continue; // header row
    if (sec.startsWith("estimated usage")) out.categories.push({ name: c[0], tokens: tok(c[1]), deferred: /deferred/i.test(c[0]) });
    else if (sec.startsWith("mcp tools")) out.mcp.push({ tool: c[0], server: c[1], tokens: tok(c[2]) });
    else if (sec.startsWith("custom agents")) out.agents.push({ name: c[0], source: c[1], tokens: tok(c[2]) });
    else if (sec.startsWith("memory files")) out.memory.push({ type: c[0], path: c[1], tokens: tok(c[2]) });
    else if (sec.startsWith("skills")) out.skills.push({ name: c[0], source: c[1], tokens: tok(c[2]) });
  }
  return out;
}

/** The "## " sections of an instruction file, biggest first: what to move out of the always-loaded file. */
export function sections(text) {
  const out = [];
  let cur = { heading: "(top)", bytes: 0 };
  for (const line of text.split("\n")) {
    if (/^#{1,2}\s/.test(line)) {
      if (cur.bytes) out.push(cur);
      cur = { heading: line.replace(/^#+\s*/, "").trim().slice(0, 70), bytes: 0 };
    }
    cur.bytes += Buffer.byteLength(line) + 1;
  }
  if (cur.bytes) out.push(cur);
  return out.map((s) => ({ ...s, tokens: approx(s.bytes) })).sort((a, b) => b.bytes - a.bytes);
}

function fileInfo(f, type) {
  if (!isFile(f)) return null;
  const text = readText(f);
  if (!text.trim()) return null;
  return { type, path: f, tokens: approx(Buffer.byteLength(text)), sections: sections(text).slice(0, 5) };
}

/** Skill folders → [{name, dir, tokens}] (tokens: what the listing carries — name + description). */
function skillsIn(dir, source) {
  const out = [];
  for (const n of ls(dir)) {
    const f = path.join(dir, n, "SKILL.md");
    if (!isFile(f)) continue;
    const fm = readText(f).match(/^---\n([\s\S]*?)\n---/);
    const desc = fm ? (fm[1].match(/^description:\s*(.*)$/m)?.[1] || "") : "";
    out.push({ name: n, source, tokens: approx(n.length + desc.length + 4) });
  }
  return out;
}

// ---------- what the project actually uses ----------

// a tool call, not a tool listing (/context output and deferred-tool lists name every tool too)
const MCP_RE = /"type"\s*:\s*"(?:tool_use|function_call)"[^{}]{0,120}?"name"\s*:\s*"mcp__(.+?)__[^"]+"/g;
const SKILL_RE = /"name"\s*:\s*"Skill"\s*,\s*"input"\s*:\s*\{\s*"skill"\s*:\s*"([^"]+)"/g;
const CMD_RE = /<command-name>\/?([^<\s]+)<\/command-name>/g;

/** MCP servers, skills and slash commands named in these transcripts. */
export function usedIn(files) {
  const mcp = new Set();
  const skills = new Set();
  for (const f of files) {
    let text;
    try {
      text = readText(f);
    } catch {
      continue;
    }
    for (const m of text.matchAll(MCP_RE)) mcp.add(m[1]);
    for (const m of text.matchAll(SKILL_RE)) skills.add(m[1]);
    for (const m of text.matchAll(CMD_RE)) skills.add(m[1]);
  }
  return { mcp, skills, scanned: files.length };
}

/** This project's most recent Claude Code transcripts (main sessions). */
export function claudeTranscripts(root, max = 30) {
  const dir = path.join(projectsBase(), root.replace(/[^A-Za-z0-9]/g, "-"));
  return ls(dir).filter((n) => n.endsWith(".jsonl")).map((n) => path.join(dir, n))
    .map((f) => ({ f, t: fs.statSync(f).mtimeMs })).sort((a, b) => b.t - a.t).slice(0, max).map((x) => x.f);
}

/** Transcripts of the sessions attached to this project's runs, by provider name. */
function runTranscripts(root) {
  const by = {};
  for (const d of findAllStateDirs(root)) {
    for (const s of loadMeta(d).sessions || []) {
      try {
        const p = providerOf(s);
        for (const f of p.locate(s)) if (f.kind === "main") (by[p.name] ??= []).push(f.file);
      } catch {
        /* a session whose transcript is gone */
      }
    }
  }
  return by;
}

/** The context of the first request of each transcript: what the agent carried before doing anything. */
export function measured(files, provider) {
  const out = [];
  for (const f of files) {
    try {
      const c = provider.context(f);
      const first = c?.series?.[0];
      if (first) out.push({ file: f, at: first[0], start: first[1], model: c.model });
    } catch {
      /* unreadable */
    }
  }
  return out.sort((a, b) => b.at - a.at);
}

/** SessionStart hook text injected at the start of a Claude Code session: [{hook, tokens, head}]. */
function hookContext(file) {
  const out = [];
  if (!file) return out;
  try {
    for (const line of readText(file).split("\n")) {
      if (!line.includes('"hook_additional_context"')) continue;
      const a = JSON.parse(line).attachment || {};
      const text = (a.content || []).map((x) => (typeof x === "string" ? x : x?.text || "")).join("\n");
      out.push({ hook: a.hookName || "hook", tokens: approx(Buffer.byteLength(text)), head: text.replace(/\s+/g, " ").slice(0, 70) });
    }
  } catch {
    /* no hook context */
  }
  return out;
}

// ---------- per agent ----------

export function runClaudeContext(root) {
  // --no-session-persistence: the probe leaves no transcript behind to be counted as a session of the project
  const r = spawnSync("claude", ["-p", "/context", "--output-format", "json", "--no-session-persistence"], { cwd: root, encoding: "utf8", timeout: 120_000, input: "" });
  if (r.status !== 0 || !r.stdout) return null;
  try {
    const j = JSON.parse(r.stdout);
    // a local command: if it ever reaches the model, say so instead of silently spending
    return { md: j.result || "", spent: (j.usage?.output_tokens || 0) + (j.usage?.input_tokens || 0) };
  } catch {
    return null;
  }
}

export function claudeInventory(root, { context = runClaudeContext } = {}) {
  const ctx = context(root);
  const parsed = ctx ? parseContext(ctx.md) : null;
  const user = readJson(path.join(HOME(), ".claude", "settings.json")) || {};
  const local = readJson(path.join(root, ".claude", "settings.local.json")) || {};
  const shared = readJson(path.join(root, ".claude", "settings.json")) || {};
  const enabled = { ...(user.enabledPlugins || {}), ...(shared.enabledPlugins || {}), ...(local.enabledPlugins || {}) };
  const plugins = Object.entries(enabled).filter(([, on]) => on).map(([id]) => {
    const short = id.split("@")[0];
    const skills = (parsed?.skills || []).filter((s) => s.source === `Plugin (${short})`);
    return { id, name: short, skills: skills.map((s) => s.name), tokens: skills.reduce((a, s) => a + s.tokens, 0) };
  });
  const servers = {};
  for (const t of parsed?.mcp || []) (servers[t.server] ??= { server: t.server, tools: 0, tokens: 0 }).tools++, (servers[t.server].tokens += t.tokens);
  const mcpjson = Object.keys(readJson(path.join(root, ".mcp.json"))?.mcpServers || {});
  const files = claudeTranscripts(root);
  const used = usedIn(files);
  const memory = (parsed?.memory || []).map((m) => ({ ...m, sections: isFile(m.path) ? sections(readText(m.path)).slice(0, 5) : [] }));
  return {
    env: "claude-code", label: "Claude Code", available: !!ctx, spent: ctx?.spent || 0,
    total: parsed?.total ?? null, categories: parsed?.categories || [],
    memory, skills: parsed?.skills || [], agents: parsed?.agents || [],
    plugins, mcp: Object.values(servers), mcpjson, disabledMcpjson: local.disabledMcpjsonServers || [],
    hooks: hookContext(files[0]), used, measured: measured(files.slice(0, 5), providerOf({ provider: "claude" })),
    cache: cacheInfo([user, shared, local], process.env, files[0] ? lastRequest(files[0]) : null),
  };
}

/** The few TOML shapes Codex's config uses: [table] / [table."quoted"] headers and `enabled = …` lines. */
export function tomlTables(text) {
  const out = [];
  let cur = null;
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\s+#.*$/, "").trim();
    const h = line.match(/^\[(?!\[)(.+)\]$/);
    if (h) {
      cur = { name: h[1].trim(), enabled: null };
      out.push(cur);
      continue;
    }
    const e = line.match(/^enabled\s*=\s*(true|false)/);
    if (e && cur) cur.enabled = e[1] === "true";
  }
  return out;
}

export function codexInventory(root, { home = HOME() } = {}) {
  const chome = process.env.CODEX_HOME || path.join(home, ".codex");
  const read = (f) => (isFile(f) ? readText(f) : "");
  const tables = [...tomlTables(read(path.join(chome, "config.toml"))), ...tomlTables(read(path.join(root, ".codex", "config.toml")))];
  const state = (prefix) => {
    const m = new Map();
    for (const t of tables) {
      const mm = t.name.match(prefix);
      const key = mm && (mm[1] ?? mm[2]);
      if (key) m.set(key, t.enabled === null ? (m.get(key) ?? true) : t.enabled);
    }
    return [...m.entries()].map(([name, on]) => ({ name, on }));
  };
  const plugins = state(/^plugins\."([^"]+)"$/);
  const mcp = state(/^mcp_servers\.(?:"([^"]+)"|([^".]+))$/);
  // AGENTS.md chain: the global one, then root → cwd (one per directory); 32 KiB cap by default
  const memory = [];
  const g = [path.join(chome, "AGENTS.override.md"), path.join(chome, "AGENTS.md")].find((f) => read(f).trim());
  if (g) memory.push(fileInfo(g, "Global"));
  for (const n of ["AGENTS.override.md", "AGENTS.md"]) {
    const f = path.join(root, n);
    if (read(f).trim()) {
      memory.push(fileInfo(f, "Project"));
      break;
    }
  }
  const skills = [
    ...skillsIn(path.join(chome, "skills"), "User (~/.codex/skills)"),
    ...skillsIn(path.join(home, ".agents", "skills"), "User (~/.agents/skills)"),
    ...skillsIn(path.join(root, ".agents", "skills"), "Project (.agents/skills)"),
  ];
  const by = runTranscripts(root);
  const files = by.codex || [];
  return {
    env: "codex", label: "Codex", available: exists(chome), memory: memory.filter(Boolean), skills, plugins, mcp,
    projectConfig: path.join(root, ".codex", "config.toml"), used: usedIn(files), measured: measured(files.slice(-5), providerOf({ provider: "codex" })),
  };
}

export function antigravityInventory(root, { home = HOME(), agy = () => spawnSync("agy", ["plugin", "list", "--json"], { encoding: "utf8", timeout: 20_000 }) } = {}) {
  const base = path.join(home, ".gemini", "antigravity");
  const mcp = Object.entries(readJson(path.join(base, "mcp_config.json"))?.mcpServers || {}).map(([name, v]) => ({ name, on: !v?.disabled }));
  let plugins = [];
  try {
    const r = agy();
    const j = r.status === 0 ? JSON.parse(r.stdout || "[]") : [];
    plugins = (Array.isArray(j) ? j : j.plugins || []).map((p) => ({ name: p.name || p.id || String(p), on: p.enabled !== false }));
  } catch {
    plugins = [];
  }
  const memory = [fileInfo(path.join(home, ".gemini", "GEMINI.md"), "Global"), fileInfo(path.join(root, "GEMINI.md"), "Project"), fileInfo(path.join(root, "AGENTS.md"), "Project")].filter(Boolean);
  const skills = [...skillsIn(path.join(base, "skills"), "User (~/.gemini/antigravity/skills)"), ...skillsIn(path.join(root, ".agents", "skills"), "Project (.agents/skills)")];
  const files = runTranscripts(root).antigravity || [];
  return {
    env: "antigravity", label: "Antigravity", available: exists(base), memory, skills, plugins, mcp,
    used: usedIn(files), measured: measured(files.slice(-5), providerOf({ provider: "antigravity" })),
  };
}

const CACHE_ENV = /^(ENABLE_PROMPT_CACHING_1H|FORCE_PROMPT_CACHING_5M|DISABLE_PROMPT_CACHING\w*|CLAUDE_CODE_(SUBAGENT_)?PROMPT_CACHE_TTL)$/;

/**
 * Claude Code prompt cache: the TTL the last request wrote with, and every cache setting that is set — in the
 * settings files (`promptCacheTtl`, `subagentPromptCacheTtl`, their `env`) or the environment. `off` when a
 * DISABLE_PROMPT_CACHING* is on: every request then pays for the whole context.
 */
export function cacheInfo(settingsList, environ = process.env, lastRow = null) {
  const set = {};
  for (const st of settingsList) {
    for (const k of ["promptCacheTtl", "subagentPromptCacheTtl"]) if (st?.[k]) set[k] = String(st[k]);
    for (const [k, v] of Object.entries(st?.env || {})) if (CACHE_ENV.test(k)) set[k] = String(v);
  }
  for (const [k, v] of Object.entries(environ)) if (CACHE_ENV.test(k) && v) set[k] = String(v);
  const off = Object.entries(set).some(([k, v]) => k.startsWith("DISABLE_PROMPT_CACHING") && v && v !== "0");
  return { ttl: lastRow?.ttl || null, model: lastRow?.model || null, effort: lastRow?.effort || null, settings: set, off };
}

function lastRequest(file) {
  try {
    return providerOf({ provider: "claude" }).scan(file).rows.sort((a, b) => a.ts - b.ts).at(-1) || null;
  } catch {
    return null;
  }
}

// ---------- report ----------

const T = {
  en: {
    title: "Context footprint — what every request carries before any work", measured: "Measured (first request of recent sessions)",
    none: "no transcript of this project yet", est: "Estimated breakdown", deferred: "loaded on demand — not in the context",
    memory: "Instruction files (re-read by every request)", biggest: "biggest sections", move: "move what is not needed on every task into a skill or a doc the agent opens on demand",
    skills: "Skill listing", plugins: "Plugins", mcp: "MCP servers", hooks: "Session-start hooks", used: "used here", unused: "not used here",
    off: "disable for this project", offGlobal: "disable (global — Antigravity has no project scope)", scanned: "transcripts scanned",
    tools: "tools", noCtx: "`claude -p /context` did not answer — is `claude` on the PATH?", spent: "WARNING: /context reached the model", trust: "Codex reads .codex/config.toml only in trusted projects",
    applyAll: "Disable every unused plugin listed above for this project", nothing: "nothing to suggest", over: "over the 32 KiB AGENTS.md cap: Codex drops the rest",
    agents: "Custom agents", ofTotal: "of the estimated start", free: "costs no context", ifLoaded: "only if its tools are loaded (on demand)", viaPlugin: "comes with a plugin — disable the plugin:",
    runIn: "run the commands below from the project root: they change only this project, except where it says global",
    cache: "Prompt cache", lastTtl: "last request wrote with TTL", noTtl: "TTL not in the transcript", settingsSet: "settings",
    cacheOff: "caching is OFF: every request pays for the whole context — remove it", cacheRule: "a model, effort or fast-mode change rebuilds it: references/token-economy.md",
  },
  pt: {
    title: "Contexto fixo — o que toda chamada carrega antes de qualquer trabalho", measured: "Medido (1ª chamada das sessões recentes)",
    none: "nenhuma transcrição deste projeto ainda", est: "Detalhamento estimado", deferred: "carregado sob demanda — não entra no contexto",
    memory: "Arquivos de instrução (relidos em toda chamada)", biggest: "maiores seções", move: "o que não é necessário em toda tarefa vai para uma skill ou um doc que o agente abre quando precisa",
    skills: "Listagem de skills", plugins: "Plugins", mcp: "Servidores MCP", hooks: "Hooks de início de sessão", used: "usado aqui", unused: "não usado aqui",
    off: "desativar neste projeto", offGlobal: "desativar (global — o Antigravity não tem escopo por projeto)", scanned: "transcrições lidas",
    tools: "ferramentas", noCtx: "`claude -p /context` não respondeu — o `claude` está no PATH?", spent: "ATENÇÃO: o /context chegou ao modelo", trust: "o Codex só lê .codex/config.toml em projetos confiáveis (trusted)",
    applyAll: "Desativar neste projeto todos os plugins não usados acima", nothing: "nada a sugerir", over: "acima do limite de 32 KiB do AGENTS.md: o Codex descarta o resto",
    agents: "Agentes customizados", ofTotal: "do início estimado", free: "não ocupa contexto", ifLoaded: "só se as ferramentas forem carregadas (sob demanda)", viaPlugin: "vem de um plugin — desative o plugin:",
    runIn: "rode os comandos abaixo na raiz do projeto: mudam só este projeto, exceto onde diz global",
    cache: "Cache de prompt", lastTtl: "a última chamada gravou com TTL", noTtl: "TTL não está na transcrição", settingsSet: "configurações",
    cacheOff: "o cache está DESLIGADO: toda chamada paga o contexto inteiro — remova", cacheRule: "trocar modelo, effort ou fast mode o reconstrói: references/token-economy.md",
  },
};

const SCRIPT = () => `node ${path.join(path.dirname(new URL(import.meta.url).pathname), "footprint.mjs")}`;

function memoryLines(inv, t, out) {
  if (!inv.memory.length) return;
  out.push(`  ${t.memory}:`);
  for (const m of [...inv.memory].sort((a, b) => b.tokens - a.tokens)) {
    out.push(`    ${k(m.tokens).padStart(6)}  ${m.type.padEnd(8)} ${m.path}${inv.env === "codex" && m.tokens * 4 > 32768 ? `  ⚠ ${t.over}` : ""}`);
    if (m.tokens >= 3000 && m.sections?.length) {
      out.push(`            ${t.biggest}: ${m.sections.slice(0, 4).map((s) => `"${s.heading}" ${k(s.tokens)}`).join(" · ")}`);
      out.push(`            → ${t.move}`);
    }
  }
}

/** Plugins as {label, tokens, used, cmd} lines; `unused` collects the disable commands. */
function pluginLines(inv, t, out, root) {
  const s = inv.used.skills;
  const usedPlugin = (name) => [...s].some((x) => x.startsWith(`${name}:`)) || [...inv.used.mcp].some((m) => m.startsWith(`plugin_${name}_`));
  const on = inv.plugins.filter((p) => p.on !== false);
  if (!on.length) return [];
  out.push(`  ${t.plugins}:`);
  const unused = [];
  for (const p of on.sort((a, b) => (b.tokens || 0) - (a.tokens || 0))) {
    const name = p.name || p.id;
    const short = String(p.id || name).split("@")[0];
    const used = usedPlugin(short);
    const id = p.id || name;
    const cmd = `${SCRIPT()} disable ${inv.env} plugin ${inv.env === "antigravity" ? name : id}`;
    const free = p.tokens === 0; // Claude Code measured it: nothing in the context (an LSP plugin, say)
    out.push(`    ${p.tokens != null ? k(p.tokens).padStart(6) : "      "}  ${id}${p.skills?.length ? ` (${p.skills.length} skills)` : ""} — ${used ? t.used : t.unused}${free ? ` · ${t.free}` : ""}`);
    if (!used && !free) {
      out.push(`            ${inv.env === "antigravity" ? t.offGlobal : t.off}: ${cmd}`);
      unused.push(id);
    }
  }
  return unused;
}

function mcpLines(inv, t, out, root) {
  const on = inv.mcp.filter((m) => m.on !== false);
  if (!on.length && !inv.mcpjson?.length) return;
  out.push(`  ${t.mcp}:`);
  // Claude Code defers MCP tools: only their names are in the context until one is loaded
  const deferred = (inv.categories || []).some((c) => c.deferred && /mcp/i.test(c.name) && c.tokens > 0);
  for (const m of on) {
    const name = m.server || m.name;
    const used = [...inv.used.mcp].some((x) => x === name || x.replace(/_/g, " ") === name.replace(/_/g, " "));
    const cost = m.tokens != null ? k(m.tokens).padStart(6) : "      ";
    out.push(`    ${cost}  ${name}${m.tools ? ` (${m.tools} ${t.tools})` : ""} — ${used ? t.used : t.unused}${deferred && m.tokens ? ` · ${t.ifLoaded}` : ""}`);
    if (used) continue;
    const fromPlugin = name.match(/^plugin_([^_]+)_/);
    if (fromPlugin) {
      out.push(`            ${t.viaPlugin} ${fromPlugin[1]}`);
      continue;
    }
    if (inv.env === "claude-code") {
      if (inv.mcpjson?.includes(name)) out.push(`            ${t.off}: ${SCRIPT()} disable claude-code mcpjson ${name}`);
      else out.push(`            ${t.off}: /mcp → ${name.replace(/^claude_ai_/, "claude.ai ").replace(/_/g, " ")} → Disable`);
    } else if (inv.env === "codex") out.push(`            ${t.off}: ${SCRIPT()} disable codex mcp ${name}`);
    else out.push(`            ${t.offGlobal}: ${SCRIPT()} disable antigravity mcp ${name}`);
  }
}

export function render(invs, root, lang = "en") {
  const t = T[lang] || T.en;
  const out = [`${t.title}`, `${root}`, `(${t.runIn})`, ""];
  for (const inv of invs) {
    if (!inv.available) continue;
    out.push(`## ${inv.label}`);
    const m = inv.measured || [];
    out.push(`  ${t.measured}: ${m.length ? m.map((x) => k(x.start)).join(", ") : t.none}${inv.used?.scanned ? ` · ${inv.used.scanned} ${t.scanned}` : ""}`);
    if (inv.env === "claude-code") {
      if (!inv.total && !inv.categories.length) out.push(`  ${t.noCtx}`);
      if (inv.spent) out.push(`  ${t.spent} (${inv.spent} tok)`);
      if (inv.categories.length) {
        out.push(`  ${t.est} (/context, ${k(inv.total)}):`);
        for (const c of inv.categories.filter((c) => !/free space|autocompact/i.test(c.name))) {
          out.push(`    ${k(c.tokens).padStart(6)}  ${c.name}${c.deferred ? ` — ${t.deferred}` : ""}`);
        }
      }
    }
    if (inv.cache) {
      const c = inv.cache;
      const set = Object.entries(c.settings).map(([k2, v]) => `${k2}=${v}`).join(", ");
      out.push(`  ${t.cache}: ${c.ttl ? `${t.lastTtl} ${c.ttl}${c.model ? ` (${c.model}${c.effort ? `, effort ${c.effort}` : ""})` : ""}` : t.noTtl}` +
        `${set ? ` · ${t.settingsSet}: ${set}` : ""} — ${t.cacheRule}`);
      if (c.off) out.push(`  ⚠ ${t.cacheOff}`);
    }
    memoryLines(inv, t, out);
    if (inv.hooks?.length) {
      out.push(`  ${t.hooks}:`);
      for (const h of inv.hooks) out.push(`    ${k(h.tokens).padStart(6)}  ${h.hook}: "${h.head}…"`);
    }
    if (inv.skills.length) {
      const total = inv.skills.reduce((a, s) => a + s.tokens, 0);
      const bySrc = {};
      for (const s of inv.skills) (bySrc[s.source] ??= { n: 0, tokens: 0 }), bySrc[s.source].n++, (bySrc[s.source].tokens += s.tokens);
      out.push(`  ${t.skills}: ${inv.skills.length} skills ~${k(total)} — ` +
        Object.entries(bySrc).sort((a, b) => b[1].tokens - a[1].tokens).slice(0, 6).map(([src, v]) => `${src} ${v.n} (~${k(v.tokens)})`).join(" · "));
    }
    if (inv.agents?.length) out.push(`  ${t.agents}: ${inv.agents.length} (~${k(inv.agents.reduce((a, x) => a + x.tokens, 0))})`);
    const unused = pluginLines(inv, t, out, root);
    mcpLines(inv, t, out, root);
    if (inv.env === "codex" && (unused.length || inv.mcp.some((x) => x.on))) out.push(`  ⚠ ${t.trust}`);
    if (unused.length > 1 && inv.env !== "antigravity") {
      out.push(`  ${t.applyAll}:`, `    ${SCRIPT()} disable ${inv.env} plugin ${unused.join(" ")}`);
    }
    out.push("");
  }
  return out.join("\n");
}

// ---------- disable ----------

function writeJson(f, o) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(o, null, 2) + "\n", "utf8");
}

/** Set `key = false` under `[header]` in a TOML file, adding the table when missing. */
export function tomlDisable(text, header, key = "enabled") {
  const lines = text ? text.split("\n") : [];
  const i = lines.findIndex((l) => l.trim() === `[${header}]`);
  if (i < 0) return `${text && !text.endsWith("\n") ? text + "\n" : text}${text ? "\n" : ""}[${header}]\n${key} = false\n`;
  let j = i + 1;
  while (j < lines.length && !/^\s*\[/.test(lines[j])) {
    if (new RegExp(`^\\s*${key}\\s*=`).test(lines[j])) {
      lines[j] = `${key} = false`;
      return lines.join("\n");
    }
    j++;
  }
  lines.splice(i + 1, 0, `${key} = false`);
  return lines.join("\n");
}

/** → {ok, did} — what changed (a file of this project, or the agy command run). */
export function disable(env, kind, name, root, { run = (cmd, args) => spawnSync(cmd, args, { encoding: "utf8" }) } = {}) {
  if (env === "claude-code" && (kind === "plugin" || kind === "mcpjson")) {
    const f = path.join(root, ".claude", "settings.local.json");
    const o = readJson(f) || {};
    if (kind === "plugin") o.enabledPlugins = { ...(o.enabledPlugins || {}), [name]: false };
    else o.disabledMcpjsonServers = [...new Set([...(o.disabledMcpjsonServers || []), name])];
    writeJson(f, o);
    return { ok: true, did: `${f}: ${kind === "plugin" ? `enabledPlugins["${name}"] = false` : `disabledMcpjsonServers += "${name}"`} (this project only; a new session picks it up)` };
  }
  if (env === "codex" && ["plugin", "mcp", "skill"].includes(kind)) {
    const f = path.join(root, ".codex", "config.toml");
    let text = isFile(f) ? readText(f) : "";
    if (kind === "skill") {
      text = `${text}${text && !text.endsWith("\n") ? "\n" : ""}${text ? "\n" : ""}[[skills.config]]\nname = "${name}"\nenabled = false\n`;
    } else {
      text = tomlDisable(text, kind === "plugin" ? `plugins."${name}"` : `mcp_servers.${/^[A-Za-z0-9_-]+$/.test(name) ? name : `"${name}"`}`);
    }
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, text, "utf8");
    return { ok: true, did: `${f}: ${kind} "${name}" disabled (read only when the project is trusted in Codex)` };
  }
  if (env === "antigravity" && (kind === "plugin" || kind === "mcp")) {
    const r = run("agy", [kind, "disable", name]);
    return { ok: r.status === 0, did: `agy ${kind} disable ${name} (global)${r.status === 0 ? "" : ` — failed: ${(r.stderr || r.stdout || "").trim()}`}` };
  }
  return { ok: false, did: `nothing to do for ${env} ${kind} — see \`footprint.mjs --help\`` };
}

// ---------- CLI ----------

const ENVS = { "claude-code": claudeInventory, codex: codexInventory, antigravity: antigravityInventory };

export function inventories(root, only = null) {
  return Object.entries(ENVS).filter(([e]) => !only || e === only).map(([, fn]) => {
    try {
      return fn(root);
    } catch (e) {
      return { env: "?", available: false, error: String(e?.message || e) };
    }
  });
}

function main(argv) {
  if (argv.includes("-h") || argv.includes("--help")) {
    console.log(readText(new URL(import.meta.url).pathname).split("\n").slice(2, 23).map((l) => l.replace(/^ \* ?/, "")).join("\n"));
    return 0;
  }
  if (argv[0] === "disable") {
    const di = argv.indexOf("--dir");
    const dir = di >= 0 ? argv[di + 1] : process.cwd();
    const rest = argv.filter((_, j) => j !== di && j !== di + 1 || di < 0);
    const [, env, kind, ...names] = rest;
    if (!env || !kind || !names.length) {
      console.error("usage: footprint.mjs disable <claude-code|codex|antigravity> <plugin|mcp|mcpjson|skill> <name…> [--dir <project>]");
      return 2;
    }
    let ok = true;
    for (const name of names) {
      const r = disable(env, kind, name, projectRootOf(dir));
      console.log(`[footprint] ${r.did}`);
      ok = ok && r.ok;
    }
    return ok ? 0 : 1;
  }
  const i = argv.indexOf("--env");
  const only = i >= 0 ? argv[i + 1] : null;
  const dir = argv.find((x, j) => !x.startsWith("--") && argv[j - 1] !== "--env") || process.cwd();
  const root = projectRootOf(dir);
  const invs = inventories(root, only);
  if (argv.includes("--json")) {
    const plain = (o) => JSON.parse(JSON.stringify(o, (key, v) => (v instanceof Set ? [...v] : v)));
    console.log(JSON.stringify(plain(invs), null, 2));
    return 0;
  }
  const lang = /^pt/i.test(String(cfgGet("language", root, null) || process.env.LANG || "")) ? "pt" : "en";
  console.log(render(invs, root, lang));
  return 0;
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
