#!/usr/bin/env node
/**
 * PostToolUse hook (Claude Code, Codex): delivers the user's dashboard notes (inbox.mjs) to the session that owns
 * the run, right after its next tool call — seconds after "Apply", without interrupting the agent.
 *
 *   agent         a subagent's call            output
 *   Claude Code   carries agent_id             {"hookSpecificOutput":{"hookEventName":"PostToolUse","additionalContext":…}}
 *   Codex         its own thread id            the same
 *
 * Antigravity and Gemini CLI have no such path here: there the notes arrive through plan.mjs start/done and the
 * stop hook. Subagents never get them from this hook — their briefs carry them (plan.mjs, spawn-hook.mjs).
 * It acts only for the main session of a run IN_PROGRESS; anything unexpected prints nothing (a broken hook must
 * never block the agent).
 *
 * Usage (installed by install-hook.sh):  node inbox-hook.mjs --env claude-code | codex  < payload
 * Node.js 18+, built-in modules only.
 */
import fs from "node:fs";
import path from "node:path";
import { normalize } from "./edit-guard.mjs";
import { deliver, INBOX } from "./inbox.mjs";
import { isFile, isMain } from "./lib.mjs";
import { parseState, runStatus } from "./state.mjs";
import { findAllStateDirs, runOfSession } from "./statedir.mjs";
import { ownedRun } from "./stop-hook.mjs";

/** The text to add to the agent's context, or "" . */
export function decide(payload, environ = process.env, envFlag = null) {
  const n = normalize(payload, envFlag, environ);
  if (n.agent || !n.sessionId || n.env === "antigravity") return "";
  // cheap first: no run of this project has an inbox → nothing to do on this tool call
  const dirs = findAllStateDirs(n.base);
  if (!dirs.some((d) => isFile(path.join(d, INBOX)))) return "";
  const d = n.env === "claude-code"
    ? ownedRun(n.base, { id: n.sessionId, provider: "claude", transcript: n.transcript })
    : runOfSession(dirs, n.sessionId);
  if (!d || !isFile(path.join(d, INBOX)) || runStatus(parseState(d)) !== "IN_PROGRESS") return "";
  return deliver(d, n.sessionId, "hook");
}

export function answer(text) {
  return text ? JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: text } }) : "";
}

export function main(argv = process.argv.slice(2)) {
  const i = argv.indexOf("--env");
  const envFlag = i >= 0 && ["claude-code", "codex"].includes(argv[i + 1]) ? argv[i + 1] : null;
  let text = "";
  try {
    const payload = JSON.parse(fs.readFileSync(0, "utf8")) || {};
    text = decide(payload, process.env, envFlag);
  } catch {
    text = "";
  }
  const out = answer(text);
  if (out) console.log(out);
  return 0;
}

if (isMain(import.meta.url)) process.exitCode = main();
