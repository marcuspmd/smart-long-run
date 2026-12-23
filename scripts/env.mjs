#!/usr/bin/env node
/**
 * Environment adapter for smart-long-run: which agent is running the skill, and what to
 * use there for goal mode, /grill-me, subagents, structured questions, models and continuity.
 *
 * Usage:
 *   node env.mjs            human summary (read it in phase 0)
 *   node env.mjs --json     machine-readable
 *   node env.mjs --get goal print one capability (environment | goal | grill_me | subagents | wake | questions | continuity | budget)
 *   node env.mjs --detect   only the environment detected from the process variables (ignores config)
 *
 * Environment = $LONGRUN_ENV, else the agent detected from the process environment, else config
 * `environment` (auto | claude-code | antigravity | gemini-cli | codex | other). The running agent beats the
 * config: a project set up from one agent and run in another must get the hooks of the one running.
 *   antigravity  ANTIGRAVITY_CONVERSATION_ID set (the agent's own shell; ANTIGRAVITY_CLI_ALIAS and
 *                friends are exported by an installed CLI into every shell and prove nothing)
 *   codex        CODEX_THREAD_ID set (Codex exports it to the shell commands it runs)
 *   gemini-cli   GEMINI_CLI=1
 *   claude-code  CLAUDECODE=1, CLAUDE_CODE_SESSION_ID or CLAUDE_PROJECT_DIR set (checked last: they leak
 *                into the shells of agents started from a Claude Code terminal)
 *   other        none of the above
 *
 * Goal mode and /grill-me: config `adapters.goal` / `adapters.grill_me` (auto | native | skill).
 * auto → the skill's own protocols everywhere — references/goal.md and references/grill-me.md —
 * with the stop hook (scripts/install-hook.sh) as the engine in Claude Code, Gemini CLI,
 * Antigravity and Codex, and optionally exposed as /long-run and /grill-me by scripts/install-commands.sh.
 * `native` hands the job to a command of the agent itself (Claude Code's built-in /goal judges a
 * condition from the conversation alone; it does not read DONE.md or run the verifier).
 */
import os from "node:os";
import path from "node:path";
import { get as cfgGet, resolvePath } from "./config_get.mjs";
import { isFile, isMain, parseArgs, readText } from "./lib.mjs";
import { KNOWN_HOOKS, findSkill, getHookConfig, isCommand } from "./hook.mjs";
import * as claudeProvider from "./providers/claude.mjs";
import { currentSession } from "./session.mjs";

/** Budget of a run when neither STATE.md nor the config sets one (kept in sync with usage.mjs). */
const DEFAULT_BUDGET = { time: "4h", tokens: "10M" };
const NO_LIMIT = new Set(["0", "none", "no", "off", "false", "-", "nenhum", "sem"]);

export const ENVIRONMENTS = ["claude-code", "antigravity", "gemini-cli", "codex", "other"];
const MARK = "smart-long-run";
export const CLASSES = ["explore", "mechanical", "implement", "complex", "verifier"];

// Default model per task class, per environment (written by init.sh --env)
export const DEFAULT_MODELS = {
  // verifier "match": the strongest model that did the work the round judges, never below implement (verifier-model.mjs)
  "claude-code": { explore: "haiku", mechanical: "haiku", implement: "sonnet", complex: "opus", verifier: "match" },
  // Antigravity resolves the tier aliases to its newest model generation, not to the main session's family:
  // with the session on "Gemini 3.8 Flash (Medium)", Model="flash" ran gemini-4-hydrogen-tiered-high and "pro"
  // gemini-4-hydrogen-tiered-xhigh, so every "flash" subagent ran on a stronger model than the main session.
  // inherit = the model the user picked; only the classes that should be stronger ask for "pro".
  antigravity: { explore: "inherit", mechanical: "inherit", implement: "inherit", complex: "pro", verifier: "pro" },
  "gemini-cli": { explore: "flash-lite", mechanical: "flash-lite", implement: "flash", complex: "pro", verifier: "match" },
  // Codex: spawn_agent inherits the session's model, and its own guidance is to leave `model` unset
  codex: Object.fromEntries(CLASSES.map((c) => [c, "inherit"])),
  other: Object.fromEntries(CLASSES.map((c) => [c, "inherit"])),
};
const CLAUDE_ALIASES = new Set(["haiku", "sonnet", "opus", "fable"]);
const GEMINI_ALIASES = new Set(["flash-lite", "flash", "pro"]);

/** [environment, reason] from the process environment. */
export function detect(environ = process.env) {
  const e = environ;
  // The per-session ids first: CLAUDE_* leak into the shells of an agent started from a Claude Code terminal.
  if (e.ANTIGRAVITY_CONVERSATION_ID) return ["antigravity", "ANTIGRAVITY_CONVERSATION_ID set"];
  if (e.CODEX_THREAD_ID) return ["codex", "CODEX_THREAD_ID set"];
  if (e.GEMINI_CLI === "1") return ["gemini-cli", "GEMINI_CLI=1"];
  if (e.CLAUDECODE === "1" || e.CLAUDE_CODE_SESSION_ID || e.CLAUDE_PROJECT_DIR) return ["claude-code", "CLAUDECODE / CLAUDE_CODE_* set"];
  return ["other", "no known agent variable"];
}

export function resolveEnvironment(root, environ = process.env) {
  const forced = String(environ.LONGRUN_ENV || "").trim().toLowerCase();
  if (ENVIRONMENTS.includes(forced)) return [forced, "LONGRUN_ENV"];
  // The agent actually running wins over the config: one project is often driven by several agents, and a
  // config written by another one would install the wrong hooks (no stop hook, no edit guard here).
  const seen = detect(environ);
  if (seen[0] !== "other") return seen;
  const v = String(cfgGet("environment", root, "auto") || "auto").trim().toLowerCase();
  if (ENVIRONMENTS.includes(v)) return [v, "config: environment"];
  return seen;
}

const hasMark = (f) => {
  try {
    return isFile(f) && readText(f).includes(MARK);
  } catch {
    return false;
  }
};

function installedCommand(root, env, name) {
  const home = os.homedir();
  let cands;
  if (env === "claude-code") cands = [path.join(root, ".claude/commands", `${name}.md`), path.join(home, ".claude/commands", `${name}.md`)];
  else if (env === "gemini-cli") cands = [path.join(root, ".gemini/commands", `${name}.toml`), path.join(home, ".gemini/commands", `${name}.toml`)];
  else return "";
  return cands.find(hasMark) || "";
}

/** Settings files the stop hook can live in, per environment (install-hook.sh). */
export function hookFiles(root, env) {
  const home = os.homedir();
  if (env === "claude-code") return [path.join(root, ".claude/settings.local.json"), path.join(root, ".claude/settings.json"), path.join(home, ".claude/settings.json")];
  if (env === "gemini-cli") return [path.join(root, ".gemini/settings.json"), path.join(home, ".gemini/settings.json")];
  if (env === "antigravity") return [path.join(root, ".agents/hooks.json"), path.join(home, ".gemini/config/hooks.json")];
  if (env === "codex") return [path.join(root, ".codex/hooks.json"), path.join(process.env.CODEX_HOME || path.join(home, ".codex"), "hooks.json")];
  return [];
}

/**
 * A hook entry counts only when it would really run here: its command carries the smart-long-run mark and
 * the script it names (`f="…"`, with $CLAUDE_PROJECT_DIR / $GEMINI_PROJECT_DIR read as this project) exists.
 * A stale entry — say a global one pointing at `$CLAUDE_PROJECT_DIR/scripts/…` of another project — is a no-op
 * there, and must not pass for an installed hook.
 */
export function liveHookScripts(file, root) {
  let text;
  try {
    if (!isFile(file)) return [];
    text = readText(file);
  } catch {
    return [];
  }
  const out = [];
  for (const m of text.matchAll(/"command"\s*:\s*"((?:[^"\\]|\\.)*)"/g)) {
    let cmd;
    try {
      cmd = JSON.parse(`"${m[1]}"`);
    } catch {
      continue;
    }
    if (!cmd.includes(MARK)) continue;
    const f = (cmd.match(/\bf="([^"]+)"/) || [])[1];
    if (!f) continue;
    const abs = f.replace(/^\$(?:\{)?(?:CLAUDE_PROJECT_DIR|GEMINI_PROJECT_DIR)(?:\})?/, root);
    if (isFile(abs)) out.push(abs);
  }
  return out;
}

export const stopHookInstalled = (root, env) => hookFiles(root, env).some((f) => liveHookScripts(f, root).some((s) => /stop-hook\.mjs$/.test(s)));

/** The agents whose PreToolUse hook can tell a subagent's write from the main session's (install-hook.sh installs it). */
export const GUARD_ENVS = new Set(["claude-code", "antigravity", "codex"]);
export const SPAWN_ENVS = new Set(["claude-code", "codex"]);
export const spawnHookInstalled = (root, env) => hookFiles(root, env).some((f) => liveHookScripts(f, root).some((s) => /spawn-hook\.mjs$/.test(s)));
export const promptHookInstalled = (root, env) => hookFiles(root, env).some((f) => liveHookScripts(f, root).some((s) => /prompt-hook\.mjs$/.test(s)));
export const inboxHookInstalled = (root, env) => hookFiles(root, env).some((f) => liveHookScripts(f, root).some((s) => /inbox-hook\.mjs$/.test(s)));
export const resumeHookInstalled = (root, env) => hookFiles(root, env).some((f) => liveHookScripts(f, root).some((s) => /resume-hook\.mjs$/.test(s)));
export const editGuardInstalled = (root, env) => hookFiles(root, env).some((f) => liveHookScripts(f, root).some((s) => /edit-guard\.mjs$/.test(s)));

/**
 * The hooks this agent should have and does not: a stop hook installed by an older version comes without the
 * edit guard, and then nothing keeps the main session from doing the parallel steps itself.
 */
export function missingHooks(root, env) {
  if (!stopHookInstalled(root, env)) return [];
  const out = GUARD_ENVS.has(env) && !editGuardInstalled(root, env) ? ["edit guard (PreToolUse)"] : [];
  if (SPAWN_ENVS.has(env) && !spawnHookInstalled(root, env)) out.push("spawn log (PreToolUse on the subagent tool)");
  if (env === "claude-code" && !promptHookInstalled(root, env)) out.push("follow-up hook (UserPromptSubmit)");
  if (env === "claude-code" && !resumeHookInstalled(root, env)) out.push("compaction resume (SessionStart)");
  if (SPAWN_ENVS.has(env) && !inboxHookInstalled(root, env)) out.push("dashboard notes (PostToolUse)");
  return out;
}


/** key: adapters.<key> · name: protocol file · command: the slash command install-commands.sh writes */
function adapter(root, env, key, name, command) {
  const mode = String(cfgGet(`adapters.${key}`, root, "auto") || "auto").trim().toLowerCase();
  if (mode === "native") {
    return { use: "native", how: `use the agent's own command for this (config adapters.${key}: native)`,
      protocol: `references/${name}.md (fallback if there is no such command)` };
  }
  const cmd = installedCommand(root, env, command);
  let how = `follow references/${name}.md`;
  if (cmd) how += ` — also available as /${command} (${cmd})`;
  else if (env === "claude-code" || env === "gemini-cli") how += ` — \`bash scripts/install-commands.sh\` exposes it as /${command}`;
  return { use: "skill", how, protocol: `references/${name}.md`, command_file: cmd };
}

/** The budget a new run starts with here: config, else the built-in default. */
export function budget(root) {
  const one = (key, dflt) => {
    const v = cfgGet(key, root, null);
    if (v === null || v === "") return `${dflt} (default)`;
    return NO_LIMIT.has(String(v).trim().toLowerCase()) ? "none" : String(v);
  };
  return `time ${one("limits.max_duration", DEFAULT_BUDGET.time)} · tokens ${one("limits.max_tokens", DEFAULT_BUDGET.tokens)}`;
}

/** A tier alias of another agent's family: a spawn with it would fail or mean something else. */
export function foreignModel(env, name) {
  if (env === "claude-code") return GEMINI_ALIASES.has(name);
  if (env === "antigravity" || env === "gemini-cli") return CLAUDE_ALIASES.has(name);
  if (env === "codex") return CLAUDE_ALIASES.has(name) || GEMINI_ALIASES.has(name);
  return false;
}

export function models(root, env) {
  const out = {};
  for (const c of CLASSES) {
    const d = DEFAULT_MODELS[env][c];
    // "auto" (and an empty value) = this environment's default for the class — never passed on as a model name:
    // `model: "auto"` is not a Claude model, so the spawn ran on the main session's (essenzza-erp: every subagent on opus)
    // models.<environment>.<class> wins; the flat models.<class> counts only when it is a name this agent knows —
    // one project is driven by several agents, and its config was written for one of them
    const own = String(cfgGet(`models.${env}.${c}`, root, "") || "").trim();
    const flat = String(cfgGet(`models.${c}`, root, "") || "").trim();
    const raw = own || (foreignModel(env, flat) ? "" : flat);
    let v = !raw || raw.toLowerCase() === "auto" ? d : raw;
    // match exists only where verifier-model.mjs reads the work (Claude Code, Gemini CLI): elsewhere, the default
    if (v === "match" && !["claude-code", "gemini-cli"].includes(env)) v = d;
    let passed = v;
    if (env === "antigravity") passed = v === "inherit" ? "inherit" : v.replace(/-/g, "_");
    else if (env === "claude-code" || env === "codex") passed = v === "inherit" ? "(omit model)" : v;
    if (v === "match") passed = "match (verification.mjs scope names it: the strongest model that did the judged work)";
    out[c] = { config: v, pass: passed };
    if (!own && foreignModel(env, flat)) out[c].ignored = flat;
  }
  return out;
}

export function modelWarnings(env, mdl) {
  const ignored = [...new Set(Object.values(mdl).map((m) => m.ignored).filter(Boolean))];
  if (ignored.length) {
    return [`models.* name another agent's models (${ignored.join(", ")}) and the environment is ${env}: its defaults are used for ` +
      `those classes. To choose them, set models.${env}.<class> in .ai/long-run.yml`];
  }
  const vals = Object.values(mdl).map((m) => m.config);
  if (env === "claude-code" && vals.some((v) => GEMINI_ALIASES.has(v))) {
    return ["models.* are Gemini aliases but the environment is Claude Code: subagent spawns would " +
      "fail. Use haiku/sonnet/opus (`bash scripts/init.sh --force --env claude-code`) or edit models.*"];
  }
  if ((env === "antigravity" || env === "gemini-cli") && vals.some((v) => CLAUDE_ALIASES.has(v))) {
    return [`models.* contain Claude aliases but the environment is ${env}: use flash-lite/flash/pro`];
  }
  if (env === "antigravity") {
    const light = ["explore", "mechanical", "implement"].filter((c) => ["flash-lite", "flash"].includes(mdl[c]?.config));
    if (light.length) {
      return [`models.${light.join("/")} = ${light.map((c) => mdl[c].config).join("/")}: Antigravity resolves these tier ` +
        "aliases to its newest model generation, not to the session's model (Model=\"flash\" has run " +
        "gemini-4-hydrogen-tiered-high under a Gemini 3.8 Flash session), so they can be stronger and costlier than the " +
        "main session. Use \"inherit\" for them (`bash scripts/init.sh --force --env antigravity` resets models.*)"];
    }
  }
  if (env === "codex" && vals.some((v) => CLAUDE_ALIASES.has(v) || GEMINI_ALIASES.has(v))) {
    return ["models.* contain Claude/Gemini aliases but the environment is Codex: use inherit (omit `model` in " +
      "spawn_agent) or a model id Codex lists (`bash scripts/init.sh --force --env codex` resets them)"];
  }
  return [];
}

/** True when the project registers scripts/mcp-server.mjs (install-mcp.sh): longrun_gate can ask as a form. */
export function mcpServerInstalled(root) {
  for (const f of [path.join(root, ".mcp.json"), path.join(root, ".gemini", "settings.json")]) {
    try {
      const servers = JSON.parse(readText(f)).mcpServers || {};
      if (Object.values(servers).some((s) => (s.args || []).some((a) => String(a).endsWith("mcp-server.mjs")))) return true;
    } catch {
      /* missing or not JSON */
    }
  }
  return false;
}

const CACHE_RULE = "set model, effort and fast mode before the gate and do not change them during the run: each change " +
  "rebuilds the prompt cache, writing the whole context again (references/token-economy.md)";

/** Claude Code: how this session's last request was made — "claude-opus-5-5 · effort high · speed standard · cache TTL 1h". */
function claudeSessionLine(environ) {
  const s = currentSession(environ);
  if (!s || s.provider !== "claude") return null;
  try {
    const f = claudeProvider.locate({ id: s.id }).find((x) => x.kind === "main");
    const last = f ? claudeProvider.scan(f.file).rows.sort((a, b) => a.ts - b.ts).at(-1) : null;
    if (!last) return null;
    return [last.model, last.effort && `effort ${last.effort}`, last.speed && `speed ${last.speed}`, last.ttl && `cache TTL ${last.ttl}`]
      .filter(Boolean).join(" · ");
  } catch {
    return null;
  }
}

/** Gemini CLI auth type from the workspace or user settings ("oauth-personal", "gemini-api-key", "vertex-ai"…), or null. */
function geminiAuth(root, home = os.homedir()) {
  for (const f of [path.join(root, ".gemini/settings.json"), path.join(home, ".gemini/settings.json")]) {
    try {
      const o = JSON.parse(readText(f));
      const t = o?.security?.auth?.selectedType || o?.selectedAuthType;
      if (t) return String(t);
    } catch {
      /* no settings here */
    }
  }
  return null;
}

const MCP_GATE = "the smart-long-run MCP tool longrun_gate (a form; kind=contract for the gate, decision for an irreversible step) — if it is not in your tools, ";

export function describe(root = null, environ = process.env) {
  root = resolvePath(root || process.cwd());
  const [env, why] = resolveEnvironment(root, environ);
  const mdl = models(root, env);
  const info = {
    environment: env,
    detected_by: why,
    goal: adapter(root, env, "goal", "goal", "long-run"),
    grill_me: adapter(root, env, "grill_me", "grill-me", "grill-me"),
    budget: budget(root),
    models: mdl,
    warnings: modelWarnings(env, mdl),
    initialized: ["yml", "yaml"].some((x) => isFile(path.join(root, ".ai", `long-run.${x}`))),
  };
  for (const h of KNOWN_HOOKS) {
    const v = getHookConfig(h, root);
    if (v && !isCommand(v) && !findSkill(v, root))
      info.warnings.push(`hook ${h} runs skill '${v}', which is not installed — install it or clear hooks.${h} in .ai/long-run.yml`);
  }
  const hook = stopHookInstalled(root, env);
  const missing = missingHooks(root, env);
  const WHY = { "edit guard (PreToolUse)": "the main session can write the files of parallel steps itself",
    "spawn log (PreToolUse on the subagent tool)": "spawns are not logged with their model and nothing stops a subagent from running on a stronger model than its class",
    "follow-up hook (UserPromptSubmit)": "a message after the run ended (or after /clear) is not linked back to the run, so that work never reaches its log, verification or report",
    "dashboard notes (PostToolUse)": "notes the user writes in the dashboard only arrive at the next plan.mjs start/done instead of the next tool call" };
  WHY["compaction resume (SessionStart)"] = "after a compaction nothing tells the session where the run stands";
  for (const m of missing) info.warnings.push(`the ${m} is NOT installed (hooks from an older version): ${WHY[m] || "it does not run"} — ` +
    "run `bash scripts/install-hook.sh` again and start a new session");
  const hooked = (event) => hook
    ? `${event} hook installed — holds the session that owns the run while it is IN_PROGRESS${missing.length ? `; ${missing.join(", ")} MISSING` : ""}`
    : `${event} hook NOT installed — offer \`bash scripts/install-hook.sh\` for unattended or multi-hour runs`;
  if (env === "claude-code") {
    info.subagents = "Agent tool — pass `model` from models.* (haiku | sonnet | opus | fable); inherit = omit it";
    info.questions = "AskUserQuestion (≤ 4 per call, recommended option first)";
    info.continuity = hooked("Stop");
    info.usage = "time and tokens, from the session transcripts";
    const now = claudeSessionLine(environ);
    info.cache = now ? `this session: ${now} — ${CACHE_RULE}` : CACHE_RULE;
  } else if (env === "antigravity") {
    info.subagents = 'invoke_subagent(TypeName="self"|"research", Role=..., Model=<models.* below: inherit|pro>, Prompt=...) — ' +
      "tier aliases run Antigravity's newest generation, not the session's model; the usage report shows the model each subagent really ran";
    info.questions = "ask_question (≤ 4 per call, recommended option first)";
    info.continuity = hooked("Stop") + "; state files survive /compact";
    info.usage = "time and tokens, from the conversation transcript";
  } else if (env === "gemini-cli") {
    info.subagents = "the CLI's subagent/delegation tool when present (model from models.*), else work in the main session";
    info.questions = "a structured question tool when present, else numbered options in the chat (recommended first)";
    info.continuity = hooked("AfterAgent") + "; resume with 'continua de onde parou'";
    info.usage = "time and tokens, from the session recording";
    info.cache = "do not change the model or thinking level during the run: each change rebuilds the prompt cache (references/token-economy.md)";
    const auth = geminiAuth(root, environ.HOME || os.homedir());
    if (auth && /oauth|login_with_google/i.test(auth))
      info.warnings.push(`Gemini CLI is signed in with OAuth (${auth}): it has no prompt cache, so every request pays for the whole context — ` +
        "an API key or Vertex AI enables caching (references/token-economy.md). Tell the user at the gate");
  } else if (env === "codex") {
    info.subagents = "spawn_agent (then wait_agent only when blocked on the result; close_agent when done) — " +
      "omit `model` unless models.* names one; no multi_agent → adversarial self-check, recorded with --deviation (references/verifier.md)";
    info.questions = "request_user_input when the session offers it (not in `codex exec`), else numbered options in the chat (recommended first)";
    info.continuity = hooked("Stop") + "; resume with `codex resume` + 'continua de onde parou'";
    info.usage = "time and tokens, from the session rollout";
  } else {
    info.subagents = "the environment's delegation tool if any (once one runs, the verifier must be a subagent too); none → adversarial self-check (references/verifier.md)";
    info.questions = "numbered options in the chat (recommended first)";
    info.continuity = "state files in .longrun/ + the goal protocol (references/goal.md); no stop hook here";
    info.usage = "wall-clock time only — tokens n/a, so only the time budget is enforceable";
  }
  // whether a finished background subagent wakes the main session (SKILL.md phase 3): only there may the turn end while
  // subagents run; elsewhere an ended turn stops the run until the user comes back
  info.wakes = ["claude-code", "antigravity"].includes(env);
  info.wake = info.wakes
    ? "a finished subagent wakes you: after spawning a parallel stage, end the turn — never poll"
    : "nothing wakes you when a subagent finishes: wait for each result in this turn (an ended turn stops the run)";
  if (mcpServerInstalled(root)) info.questions = MCP_GATE + info.questions;
  return info;
}

// not in info.warnings: those are things that are broken; without a config the run still works, on defaults
const NOT_INITIALIZED = "this project has no .ai/long-run.yml (init was not run). Tell the user now, in one line: " +
  "`/smart-long-run init` sets up its commands, models, budget and hooks. Do not stop for it: this run uses the defaults";

export function human(info) {
  const lines = [
    `environment: ${info.environment}  (${info.detected_by})`,
    `goal mode:   ${info.goal.use} — ${info.goal.how}`,
    `/grill-me:   ${info.grill_me.use} — ${info.grill_me.how}`,
    `subagents:   ${info.subagents}`,
    `wake:        ${info.wake}`,
    `questions:   ${info.questions}`,
    `continuity:  ${info.continuity}`,
    `usage:       ${info.usage}`,
    `budget:      ${info.budget}  (confirmed at the gate; "none" must be an explicit choice)`,
    "models:      " + Object.entries(info.models).map(([c, m]) => `${c} → ${m.pass}`).join(" · "),
  ];
  const v = info.models?.verifier?.config;
  if (["claude-code", "gemini-cli"].includes(info.environment) && v && v === info.models?.complex?.config)
    lines.push(`note:        models.verifier is ${v} for every round — \`verifier: "match"\` in .ai/long-run.yml runs it on the strongest model that did the work (cheaper when the work was ${info.models.implement?.config}), never weaker`);
  if (info.cache) lines.push(`cache:       ${info.cache}`);
  for (const w of info.warnings) lines.push(`WARNING: ${w}`);
  if (!info.initialized) lines.push(`WARNING: ${NOT_INITIALIZED}`);
  return lines.join("\n");
}

if (isMain(import.meta.url)) {
  const GETS = ["environment", "goal", "grill_me", "subagents", "wake", "questions", "continuity", "usage", "budget"];
  let a;
  try {
    a = parseArgs(process.argv.slice(2), {
      "--json": { name: "json", type: "bool" }, "--detect": { name: "detect", type: "bool" }, "--get": { name: "get", type: "string" }, "--root": { name: "root", type: "string" },
    }).opts;
    if (a.get && !GETS.includes(a.get)) throw new Error(`--get must be one of: ${GETS.join(", ")}`);
  } catch (e) {
    console.error(`env.mjs: ${e.message}`);
    process.exit(2);
  }
  const info = a.detect ? null : describe(a.root);
  if (a.detect) console.log(detect()[0]);
  else if (a.get) {
    const v = info[a.get];
    console.log(v && typeof v === "object" ? v.use : v);
  } else if (a.json) console.log(JSON.stringify(info, null, 2));
  else console.log(human(info));
}
