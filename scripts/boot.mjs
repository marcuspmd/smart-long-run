#!/usr/bin/env node
/**
 * Phase 0 in one call: the configuration (without comments or blank lines), the project memory and the env.mjs
 * report — instead of load-config.sh + read-memory.sh + env.mjs, three requests that each re-read the context.
 * load-config.sh printed the whole yml with its comments (~5.5k chars for 72 lines of values) — speed-and-cost.md.
 *
 * Usage: node boot.mjs [project dir]
 * Node.js 18+, built-in modules only.
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { resolvePath } from "./config_get.mjs";
import { describe, human } from "./env.mjs";
import { SCRIPTS_DIR, isMain } from "./lib.mjs";

/** A yml without full-line comments, trailing comments (outside quotes) and blank lines; "# ---" headers kept. */
export function compactYaml(text) {
  const out = [];
  for (const line of String(text).split(/\r?\n/)) {
    if (/^# ---/.test(line) || /^# No smart-long-run/.test(line) || /^# (Defaults|Create)/.test(line)) { out.push(line); continue; }
    if (/^\s*#/.test(line) || !line.trim()) continue;
    let q = null;
    let cut = line.length;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (q) { if (ch === q) q = null; continue; }
      if (ch === '"' || ch === "'") q = ch;
      else if (ch === "#" && (i === 0 || /\s/.test(line[i - 1]))) { cut = i; break; }
    }
    const kept = line.slice(0, cut).replace(/\s+$/, "");
    if (kept.trim()) out.push(kept);
  }
  return out.join("\n");
}

const bash = (script, root) => {
  const r = spawnSync("bash", [path.join(SCRIPTS_DIR, script)], { cwd: root, encoding: "utf8" });
  return `${r.stdout || ""}${r.stderr || ""}`.trim();
};

export function boot(root) {
  const config = compactYaml(bash("load-config.sh", root));
  const memory = bash("read-memory.sh", root).replace(/<!--[\s\S]*?-->\n?/g, "").replace(/\n{3,}/g, "\n\n");
  let env;
  try {
    env = human(describe(root));
  } catch (e) {
    env = `env.mjs failed: ${e.message}`;
  }
  return [`## Config`, config, "", `## Memory`, memory, "", `## Environment (env.mjs)`, env].join("\n");
}

if (isMain(import.meta.url)) console.log(boot(resolvePath(process.argv[2] || process.cwd())));
