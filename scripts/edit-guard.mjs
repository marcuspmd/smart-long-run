#!/usr/bin/env node
/**
 * PreToolUse hook (Claude Code): the main session may not write the files of a step that DONE.md lets run
 * in parallel — those belong to the subagents `plan.mjs start` hands them to. A subagent's own tool calls
 * carry `agent_id` in the payload and always pass.
 *
 * Usage (installed by install-hook.sh --env claude-code, matcher Write|Edit|MultiEdit|NotebookEdit|Bash):
 *   node edit-guard.mjs --env claude-code   < hook payload on stdin
 *
 * It acts only for the session that owns an IN_PROGRESS run (session.mjs), and only on a step that
 *   - shares a parallel group of DONE.md's schedule with another step (inParallelGroup), and
 *   - is not done, and has no valid `deviation:` in LOG.md (the only valid one: subagents cannot be used).
 * The step's files are its `files:` plus the test files named after them (test_x.py for x.py).
 * Bash commands are checked for redirections (`> f`, `>> f`) and `tee f` only — a best effort.
 * Anything unexpected lets the call through: a broken guard must never block the agent.
 * Node.js 18+, built-in modules only.
 */
import fs from "node:fs";
import path from "node:path";
import { isMain } from "./lib.mjs";
import { deviations, inParallelGroup } from "./plan.mjs";
import { projectRoot } from "./config_get.mjs";
import { parsePlan, parseState, runStatus } from "./state.mjs";
import { ownedRun } from "./stop-hook.mjs";
import { globRe } from "./waves.mjs";

const WRITE_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);

/** Paths a tool call would write, as given (absolute or relative). */
export function targets(tool, input = {}) {
  if (WRITE_TOOLS.has(tool)) return [input.file_path || input.notebook_path].filter(Boolean);
  if (tool !== "Bash") return [];
  const cmd = String(input.command || "");
  const out = [];
  for (const m of cmd.matchAll(/(?:^|[^<>&0-9])>{1,2}\s*(['"]?)([^\s'";|&<>()]+)\1/g)) out.push(m[2]);
  for (const m of cmd.matchAll(/\btee\s+(?:-a\s+)?(['"]?)([^\s'";|&<>()]+)\1/g)) out.push(m[2]);
  return out.filter((p) => !/^\/dev\//.test(p) && p !== "&1" && p !== "&2");
}

const stemOf = (x) => path.basename(x).replace(/\.[^.]*$/, "").replace(/^test_|_test$|\.(spec|test)$/g, "").toLowerCase();

/** The protected step a project-relative path belongs to, or null. */
export function ownerOf(d, rel) {
  const plan = parsePlan(d);
  const devs = deviations(d);
  for (const t of plan.tasks) {
    if (t.status === "done" || !t.files.length) continue;
    if (devs.some((x) => x.valid && x.text.includes(t.id))) continue;
    const mine = t.files.some((g) => globRe(g).test(rel)) ||
      (/(^|\/)(tests?|__tests__|spec)\/|(^|\/)test_|_test\.|\.(spec|test)\./.test(rel) &&
        t.files.map((g) => stemOf(g.replace(/[*?{].*$/, ""))).some((s) => s.length > 2 && stemOf(rel) === s));
    if (mine && inParallelGroup(d, t)) return t;
  }
  return null;
}

/** The deny reason for this payload, or null to let it through. */
export function decide(payload, environ = process.env) {
  const p = payload && typeof payload === "object" ? payload : {};
  if (p.agent_id) return null; // a subagent: exactly who should write these files
  const files = targets(p.tool_name, p.tool_input);
  if (!files.length || !p.session_id) return null;
  const base = environ.CLAUDE_PROJECT_DIR || p.cwd || process.cwd();
  // same lookup as the stop hook: binds a session whose transcript shows the attach token of a new run
  const d = ownedRun(base, { id: p.session_id, provider: "claude", transcript: p.transcript_path || null });
  if (!d || runStatus(parseState(d)) !== "IN_PROGRESS") return null;
  const root = projectRoot(d);
  // realpath of the nearest existing ancestor (the file itself may not exist yet; /var vs /private/var on macOS)
  const real = (x) => {
    let cur = path.resolve(x);
    const rest = [];
    for (;;) {
      try {
        return path.join(fs.realpathSync(cur), ...rest);
      } catch {
        const up = path.dirname(cur);
        if (up === cur) return path.resolve(x);
        rest.unshift(path.basename(cur));
        cur = up;
      }
    }
  };
  for (const f of files) {
    const abs = path.isAbsolute(f) ? f : path.join(p.cwd || root, f);
    const rel = path.relative(real(root), real(abs)).split(path.sep).join("/");
    if (rel.startsWith("..") || rel.startsWith(".longrun/")) continue;
    const t = ownerOf(d, rel);
    if (!t) continue;
    const plan = parsePlan(d);
    const mates = plan.tasks.filter((x) => x.status !== "done" && x.id !== t.id && inParallelGroup(d, x)).map((x) => x.id);
    return `smart-long-run: ${rel} belongs to step ${t.id} (${t.criteria.join(", ")}), which DONE.md lets run in parallel` +
      (mates.length ? ` with ${mates.join(", ")}` : "") + ". The main session does not write it: run " +
      `\`plan.mjs start ${[t.id, ...mates].join(" ")}\` and spawn one subagent per brief it prints, all in one message. ` +
      `Only if subagents cannot be used here: \`plan.mjs start ${t.id} --by main --deviation "why"\`. ` +
      "Shared wiring (an index, a router, a CLI that imports them) is yours — keep it out of the steps' files:.";
  }
  return null;
}

export function main() {
  let payload = {};
  try {
    payload = JSON.parse(fs.readFileSync(0, "utf8")) || {};
  } catch {
    payload = {};
  }
  let reason = null;
  try {
    reason = decide(payload);
  } catch {
    reason = null;
  }
  if (reason) {
    console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } }));
  }
  return 0;
}

if (isMain(import.meta.url)) process.exitCode = main();
