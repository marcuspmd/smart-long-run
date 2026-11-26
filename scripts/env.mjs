#!/usr/bin/env node
/**
 * Environment adapter for smart-long-run: which agent is running the skill, and what to
 * use there for /goal, /grill-me, subagents, structured questions, models and continuity.
 *
 * Usage:
 *   node env.mjs            human summary (read it in phase 0)
 *   node env.mjs --json     machine-readable
 *   node env.mjs --get goal print one capability (environment | goal | grill_me | subagents | questions | continuity)
 *   node env.mjs --detect   only the environment detected from the process variables (ignores config)
 *
 * Environment = $LONGRUN_ENV, else config `environment` (auto | claude-code | antigravity |
 * gemini-cli | other), else — under auto — detected from the process environment:
 *   claude-code  CLAUDECODE=1, CLAUDE_CODE_SESSION_ID or CLAUDE_PROJECT_DIR set
 *   gemini-cli   GEMINI_CLI=1
 *   other        none of the above
 * Antigravity has no reliable marker variable (an installed CLI exports ANTIGRAVITY_* even
 * when another agent is running), so it is never guessed: init asks and writes
 * `environment: antigravity`. Undetected, the skill's own protocols still work.
 *
 * /goal and /grill-me: config `adapters.goal` / `adapters.grill_me` (auto | native | skill).
 * auto → native only in Antigravity (where both commands exist); everywhere else the skill's
 * own protocols are used — references/goal.md and references/grill-me.md — optionally exposed
 * as slash commands by scripts/install-commands.sh.
 */
import os from "node:os";
import path from "node:path";
import { get as cfgGet, resolvePath } from "./config_get.mjs";
import { isFile, isMain, parseArgs, readText } from "./lib.mjs";

export const ENVIRONMENTS = ["claude-code", "antigravity", "gemini-cli", "other"];
const MARK = "smart-long-run";
export const CLASSES = ["explore", "mechanical", "implement", "complex", "verifier"];

// Default model per task class, per environment (written by init.sh --env)
export const DEFAULT_MODELS = {
  "claude-code": { explore: "haiku", mechanical: "haiku", implement: "sonnet", complex: "opus", verifier: "opus" },
  antigravity: { explore: "flash-lite", mechanical: "flash-lite", implement: "flash", complex: "pro", verifier: "pro" },
  "gemini-cli": { explore: "flash-lite", mechanical: "flash-lite", implement: "flash", complex: "pro", verifier: "pro" },
  other: Object.fromEntries(CLASSES.map((c) => [c, "inherit"])),
};
const CLAUDE_ALIASES = new Set(["haiku", "sonnet", "opus", "fable"]);
const GEMINI_ALIASES = new Set(["flash-lite", "flash", "pro"]);

/** [environment, reason] from the process environment. */
export function detect(environ = process.env) {
  const e = environ;
  if (e.CLAUDECODE === "1" || e.CLAUDE_CODE_SESSION_ID || e.CLAUDE_PROJECT_DIR) return ["claude-code", "CLAUDECODE / CLAUDE_CODE_* set"];
  if (e.GEMINI_CLI === "1") return ["gemini-cli", "GEMINI_CLI=1"];
  return ["other", "no known agent variable"];
}

export function resolveEnvironment(root, environ = process.env) {
  const forced = String(environ.LONGRUN_ENV || "").trim().toLowerCase();
  if (ENVIRONMENTS.includes(forced)) return [forced, "LONGRUN_ENV"];
  const v = String(cfgGet("environment", root, "auto") || "auto").trim().toLowerCase();
  if (ENVIRONMENTS.includes(v)) return [v, "config: environment"];
  return detect(environ);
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

function stopHookInstalled(root) {
  return [path.join(root, ".claude/settings.local.json"), path.join(root, ".claude/settings.json"),
    path.join(os.homedir(), ".claude/settings.json")].some(hasMark);
}

function adapter(root, env, key, name) {
  const mode = String(cfgGet(`adapters.${key}`, root, "auto") || "auto").trim().toLowerCase();
  const native = mode === "native" || (mode === "auto" && env === "antigravity");
  if (native) {
    return { use: "native", how: `use the environment's own /${name} command`,
      protocol: `references/${name}.md (fallback if /${name} is unavailable)` };
  }
  const cmd = installedCommand(root, env, name);
  let how = `follow references/${name}.md (smart-long-run's own /${name})`;
  if (cmd) how += ` — also available as /${name} (${cmd})`;
  else if (env === "claude-code" || env === "gemini-cli") how += ` — \`bash scripts/install-commands.sh\` exposes it as /${name}`;
  return { use: "skill", how, protocol: `references/${name}.md`, command_file: cmd };
}

export function models(root, env) {
  const out = {};
  for (const c of CLASSES) {
    const d = DEFAULT_MODELS[env][c];
    const v = String(cfgGet(`models.${c}`, root, d) || d);
    let passed = v;
    if (env === "antigravity") passed = v === "inherit" ? "inherit" : v.replace(/-/g, "_");
    else if (env === "claude-code") passed = v === "inherit" ? "(omit model)" : v;
    out[c] = { config: v, pass: passed };
  }
  return out;
}

export function modelWarnings(env, mdl) {
  const vals = Object.values(mdl).map((m) => m.config);
  if (env === "claude-code" && vals.some((v) => GEMINI_ALIASES.has(v))) {
    return ["models.* are Gemini aliases but the environment is Claude Code: subagent spawns would " +
      "fail. Use haiku/sonnet/opus (`bash scripts/init.sh --force --env claude-code`) or edit models.*"];
  }
  if ((env === "antigravity" || env === "gemini-cli") && vals.some((v) => CLAUDE_ALIASES.has(v))) {
    return [`models.* contain Claude aliases but the environment is ${env}: use flash-lite/flash/pro`];
  }
  return [];
}

export function describe(root = null, environ = process.env) {
  root = resolvePath(root || process.cwd());
  const [env, why] = resolveEnvironment(root, environ);
  const mdl = models(root, env);
  const info = {
    environment: env,
    detected_by: why,
    goal: adapter(root, env, "goal", "goal"),
    grill_me: adapter(root, env, "grill_me", "grill-me"),
    models: mdl,
    warnings: modelWarnings(env, mdl),
  };
  if (env === "claude-code") {
    info.subagents = "Agent tool — pass `model` from models.* (haiku | sonnet | opus | fable); inherit = omit it";
    info.questions = "AskUserQuestion (≤ 4 per call, recommended option first)";
    info.continuity = stopHookInstalled(root)
      ? "Stop hook installed — keeps the run going while IN_PROGRESS"
      : "Stop hook NOT installed — offer `bash scripts/install-hook.sh` for multi-hour runs";
  } else if (env === "antigravity") {
    info.subagents = 'invoke_subagent(TypeName="self"|"research", Role=..., Model=flash_lite|flash|pro|inherit, Prompt=...)';
    info.questions = "ask_question (≤ 4 per call, recommended option first)";
    info.continuity = "native /goal keeps the session on the task; state files survive /compact";
  } else if (env === "gemini-cli") {
    info.subagents = "the CLI's subagent/delegation tool when present (model from models.*), else work in the main session";
    info.questions = "a structured question tool when present, else numbered options in the chat (recommended first)";
    info.continuity = "state files in .longrun/ + the goal protocol (references/goal.md); resume with 'continua de onde parou'";
  } else {
    info.subagents = "the environment's delegation tool if any; none → adversarial self-check (references/verifier.md)";
    info.questions = "numbered options in the chat (recommended first)";
    info.continuity = "state files in .longrun/ + the goal protocol (references/goal.md)";
  }
  return info;
}

export function human(info) {
  const lines = [
    `environment: ${info.environment}  (${info.detected_by})`,
    `/goal:       ${info.goal.use} — ${info.goal.how}`,
    `/grill-me:   ${info.grill_me.use} — ${info.grill_me.how}`,
    `subagents:   ${info.subagents}`,
    `questions:   ${info.questions}`,
    `continuity:  ${info.continuity}`,
    "models:      " + Object.entries(info.models).map(([c, m]) => `${c} → ${m.pass}`).join(" · "),
  ];
  for (const w of info.warnings) lines.push(`WARNING: ${w}`);
  return lines.join("\n");
}

if (isMain(import.meta.url)) {
  const GETS = ["environment", "goal", "grill_me", "subagents", "questions", "continuity"];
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
