#!/usr/bin/env node
/**
 * Lifecycle hooks runner for smart-long-run.
 *
 * Supports running custom validation commands, telemetry logging, and triggering
 * external skills (such as running smart-plan-review after grill-me).
 *
 * Configured under `hooks:` in `.ai/long-run.yml`:
 *   hooks:
 *     post_grill_me: "smart-plan-review"   # skill to run after /grill-me / contract
 *     post_contract: ""
 *     post_plan: "smart-plan-review"
 *     pre_execution: ""
 *     post_execution: ""
 *     post_verification: "smart-code-review"
 *     on_change_of_approach: ""
 *     on_decision: ""
 *
 * A value with a space, path separator or shell metacharacter (or ending in .sh/.py/.js/.mjs)
 * is run as a shell command from the project root; anything else is a skill name the agent
 * must invoke. Every trigger is recorded in LOG.md. Optional — see references/optional.md.
 * (This is not the stop hook that keeps the agent going: that is stop-hook.mjs.)
 *
 * Usage:
 *   node hook.mjs run <hook_name> [state_dir] [--reason "..."] [--evidence "..."] [--json]
 *   node hook.mjs get <hook_name>
 *   node hook.mjs list [--json]
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { get as cfgGet, projectRoot, resolvePath } from "./config_get.mjs";
import { isMain, parseArgs } from "./lib.mjs";
import { findStateDir } from "./statedir.mjs";
import { recordEvent } from "./telemetry.mjs";

export const KNOWN_HOOKS = [
  "post_grill_me",
  "post_contract",
  "post_plan",
  "pre_execution",
  "post_execution",
  "post_verification",
  "on_change_of_approach",
  "on_decision",
];

/** hooks.<name> from .ai/long-run.yml ("" when unset). */
export function getHookConfig(name, root = null) {
  const v = cfgGet(`hooks.${name}`, root, "");
  return v ? String(v).trim() : "";
}

export function listHooks(root = null) {
  const out = {};
  for (const h of KNOWN_HOOKS) {
    const v = getHookConfig(h, root);
    if (v) out[h] = v;
  }
  return out;
}

/** True when the target is a shell command/script rather than a skill name. */
export function isCommand(target) {
  if (!target) return false;
  const t = target.trim();
  if ([..." /\\><|&;$()`="].some((ch) => t.includes(ch))) return true;
  return [".sh", ".py", ".js", ".mjs"].some((ext) => t.endsWith(ext));
}

export function runHook(name, stateDir, { reason = "", evidence = "", envExtra = {} } = {}) {
  stateDir = resolvePath(stateDir);
  const root = projectRoot(stateDir);
  const value = getHookConfig(name, root);
  if (!value) return { status: "noop", hook: name, message: `No hook configured for '${name}'.` };

  // LONGRUN_DIR is what hook commands written for 1.2 read; LONGRUN_RUN is what the skill's own scripts resolve
  const env = { ...process.env, LONGRUN_DIR: stateDir, LONGRUN_RUN: stateDir, LONGRUN_SLUG: path.basename(stateDir), HOOK_NAME: name, ...envExtra };

  // 1. Executable command / script
  if (isCommand(value)) {
    const res = spawnSync(value, { shell: true, cwd: root, env, encoding: "utf8", timeout: 120_000 });
    if (res.error) {
      recordEvent({ stateDir, event: `hook_${name}`, decision: `Hook '${name}' failed to execute`,
        rationale: String(res.error.message), evidence, metadata: { hook: name, error: String(res.error.message) } });
      return { status: "error", hook: name, error: String(res.error.message) };
    }
    const stdout = res.stdout || "";
    const stderr = res.stderr || "";
    const code = res.status ?? 1;
    const ok = code === 0 ? "success" : "failed";
    recordEvent({ stateDir, event: `hook_${name}`, decision: `Executed hook '${name}' (${ok})`,
      rationale: reason || `Triggered command: ${value}`, evidence: evidence || stdout.trim() || stderr.trim(),
      metadata: { hook: name, command: value, exit_code: code } });
    return { status: "executed", hook: name, command: value, exit_code: code, stdout, stderr };
  }

  // 2. Skill invocation required (e.g. smart-plan-review, smart-code-review)
  recordEvent({ stateDir, event: `hook_${name}`, decision: `Delegating to skill '${value}' via hook '${name}'`,
    rationale: reason || `Post-hook '${name}' requires running skill '${value}'`, evidence, metadata: { hook: name, skill: value } });
  const extra = name === "post_verification"
    ? " Run it before the final verifier round. Each blocking finding you fix gets a new criterion D<n> in DONE.md whose verify: runs a regression test written for that finding (the edge case, not only the happy path), so the final round judges the fix."
    : "";
  return { status: "invoke_skill", hook: name, skill: value, message: `Run skill '${value}' to validate ${name} before proceeding.${extra}` };
}

function main(argv) {
  const [action, ...rest] = argv;
  let a;
  let pos;
  try {
    ({ opts: a, positionals: pos } = parseArgs(rest, {
      "--reason": { name: "reason", type: "string", default: "" },
      "-r": { name: "reason", type: "string" },
      "--evidence": { name: "evidence", type: "string", default: "" },
      "-e": { name: "evidence", type: "string" },
      "--json": { name: "json", type: "bool" },
    }));
  } catch (e) {
    console.error(`hook.mjs: ${e.message}`);
    return 2;
  }

  if (action === "get" && pos[0]) {
    const v = getHookConfig(pos[0]);
    if (!v) return 1;
    console.log(v);
    return 0;
  }
  if (action === "list") {
    const hooks = listHooks();
    if (a.json) console.log(JSON.stringify(hooks, null, 2));
    else if (!Object.keys(hooks).length) console.log("No lifecycle hooks configured in .ai/long-run.yml.");
    else for (const [k, v] of Object.entries(hooks)) console.log(`  ${k}: ${v}`);
    return 0;
  }
  if (action === "run" && pos[0]) {
    const arg = pos[1] || ".";
    const resolved = findStateDir(arg) || resolvePath(arg);
    const r = runHook(pos[0], resolved, { reason: a.reason || "", evidence: a.evidence || "" });
    if (a.json) {
      console.log(JSON.stringify(r, null, 2));
    } else if (r.status === "noop" || r.status === "invoke_skill") {
      console.log(`[hook] ${r.message}`);
    } else if (r.status === "executed") {
      console.log(`[hook] Executed '${r.command}' (exit ${r.exit_code})`);
      if (r.stdout.trim()) console.log(r.stdout.trim());
    } else if (r.status === "error") {
      console.error(`[hook ERROR] ${r.error}`);
      return 1;
    }
    return 0;
  }
  console.log("usage: node hook.mjs run <hook_name> [state_dir] [--reason ...] [--evidence ...] [--json]\n" +
    "       node hook.mjs get <hook_name>\n       node hook.mjs list [--json]");
  return 1;
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
