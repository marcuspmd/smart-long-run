#!/usr/bin/env node
/**
 * Render assets/templates/long-run.yml into a config file (called by init.sh).
 *
 * Usage: node render_config.mjs <out> --language L --mode M --env E [--detected-env E]
 *                        [--test CMD] [--lint CMD] [--typecheck CMD] [--build CMD]
 *                        [--hooks review|none] [--budget-time 3h|none] [--budget-tokens 5M|none]
 *                        (budget flags left out → the defaults: 4h and 10M tokens)
 *                        [--max-agents 4] [--max-rounds 10] [--handoff-context 150k|none] [--context-window 200k|1M]
 *                        (--context-window left out → commented in the file: the dashboard reads it from the agent)
 *                        [--unversioned] [--no-auto-memory] [--criterion TEXT ...]
 */
import fs from "node:fs";
import path from "node:path";
import { CLASSES, DEFAULT_MODELS, ENVIRONMENTS } from "./env.mjs";
import { SCRIPTS_DIR, isMain, parseArgs, readText } from "./lib.mjs";

const TPL = path.join(SCRIPTS_DIR, "..", "assets/templates/long-run.yml");

const q = (v) => String(v).replace(/\\/g, "\\\\").replace(/"/g, '\\"');

const count = (v, dflt, flag) => {
  const s = String(v || dflt);
  if (!/^[1-9]\d*$/.test(s)) throw new Error(`invalid ${flag} '${s}' (a positive whole number)`);
  return s;
};

/** "200k", "1M", "200000" → "200000": context_window is read as a plain number. */
function tokens(v) {
  const m = String(v).trim().match(/^(\d+(?:\.\d+)?)\s*([km])?$/i);
  const n = m ? Math.round(parseFloat(m[1]) * ({ k: 1e3, m: 1e6 }[m[2]?.toLowerCase()] || 1)) : 0;
  if (!n) throw new Error(`invalid --context-window '${v}' (e.g. 200000, 200k, 1M)`);
  return String(n);
}

export function render(a) {
  const handoff = String(a.handoff_context || "150k").trim();
  if (!/^(none|\d+(\.\d+)?\s*[km]?)$/i.test(handoff)) throw new Error(`invalid --handoff-context '${handoff}' (e.g. 150k, none)`);
  const modelEnv = a.env === "auto" ? a.detected_env : a.env;
  const mdl = DEFAULT_MODELS[modelEnv] || DEFAULT_MODELS.other;
  const review = a.hooks === "review";
  const subs = {
    "{{MAX_ROUNDS}}": count(a.max_rounds, 10, "--max-rounds"),
    "{{MAX_AGENTS}}": count(a.max_agents, 4, "--max-agents"),
    "{{HANDOFF_CONTEXT}}": handoff,
    "{{CONTEXT_WINDOW}}": a.context_window ? `context_window: ${tokens(a.context_window)}` : "# context_window: 200000\n# or per model: { opus: 1000000, default: 200000 }",
    "{{LANGUAGE}}": q(a.language), "{{MODE}}": a.mode, "{{ENVIRONMENT}}": a.env,
    "{{CMD_TEST}}": q(a.test), "{{CMD_LINT}}": q(a.lint),
    "{{CMD_TYPECHECK}}": q(a.typecheck), "{{CMD_BUILD}}": q(a.build),
    "{{MAX_DURATION}}": q(a.budget_time || "4h"),
    "{{MAX_TOKENS}}": q(a.budget_tokens || "10M"),
    "{{VERSIONED}}": a.unversioned ? "false" : "true",
    "{{AUTO_MEMORY}}": a.no_auto_memory ? "false" : "true",
    "{{HOOK_PLAN_REVIEW}}": review ? "smart-plan-review" : "",
    "{{HOOK_CODE_REVIEW}}": review ? "smart-code-review" : "",
  };
  for (const c of CLASSES) subs[`{{MODEL_${c.toUpperCase()}}}`] = mdl[c];
  let s = readText(TPL);
  for (const [k, v] of Object.entries(subs)) s = s.split(k).join(v);
  const crits = a.criterion.map((c) => c.trim()).filter(Boolean);
  if (crits.length) {
    s = s.replace("always_criteria: []", () => "always_criteria:\n" + crits.map((c) => `  - "${q(c)}"`).join("\n"));
  }
  return s;
}

const SPEC = {
  "--language": { name: "language", type: "string", default: "pt-BR" },
  "--mode": { name: "mode", type: "string", default: "auto" },
  "--env": { name: "env", type: "string", default: "auto" },
  "--detected-env": { name: "detected_env", type: "string", default: "other" },
  "--hooks": { name: "hooks", type: "string", default: "none" },
  "--test": { name: "test", type: "string", default: "" },
  "--lint": { name: "lint", type: "string", default: "" },
  "--typecheck": { name: "typecheck", type: "string", default: "" },
  "--build": { name: "build", type: "string", default: "" },
  "--budget-time": { name: "budget_time", type: "string", default: "" },
  "--budget-tokens": { name: "budget_tokens", type: "string", default: "" },
  "--max-agents": { name: "max_agents", type: "string", default: "" },
  "--max-rounds": { name: "max_rounds", type: "string", default: "" },
  "--handoff-context": { name: "handoff_context", type: "string", default: "" },
  "--context-window": { name: "context_window", type: "string", default: "" },
  "--unversioned": { name: "unversioned", type: "bool" },
  "--no-auto-memory": { name: "no_auto_memory", type: "bool" },
  "--criterion": { name: "criterion", type: "list" },
};

if (isMain(import.meta.url)) {
  try {
    const { opts: a, positionals } = parseArgs(process.argv.slice(2), SPEC);
    const choices = { mode: ["auto", "lean", "full"], env: ["auto", ...ENVIRONMENTS], detected_env: ENVIRONMENTS, hooks: ["review", "none"] };
    for (const [k, allowed] of Object.entries(choices)) {
      if (!allowed.includes(a[k])) throw new Error(`invalid ${k} '${a[k]}' (${allowed.join("|")})`);
    }
    if (positionals.length !== 1) throw new Error("usage: render_config.mjs <out> [options]");
    const out = positionals[0];
    fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    fs.writeFileSync(out, render(a), "utf8");
  } catch (e) {
    console.error(`render_config.mjs: ${e.message}`);
    process.exit(2);
  }
}
