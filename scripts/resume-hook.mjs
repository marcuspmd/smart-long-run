#!/usr/bin/env node
/**
 * SessionStart hook, matcher "compact" (Claude Code): right after the context was compacted, tells the session
 * that owns an IN_PROGRESS run where it stands — the summary may have lost it, the state files did not.
 * Anything unexpected prints nothing (a broken hook must never block the session).
 *
 * Usage (installed by install-hook.sh):  node resume-hook.mjs --env claude-code  < payload
 * Node.js 18+, built-in modules only.
 */
import fs from "node:fs";
import path from "node:path";
import { isMain, SCRIPTS_DIR } from "./lib.mjs";
import { progress, progressLine } from "./plan.mjs";
import { parseDone, parseState, runStatus } from "./state.mjs";
import { normalize, ownedRun } from "./stop-hook.mjs";

const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** The context to add after a compaction, or "". */
export function decide(payload, environ = process.env, envFlag = null) {
  if (payload?.source !== "compact" || payload?.agent_id) return "";
  const n = normalize(payload, envFlag, environ);
  if (!n.sessionId) return "";
  const d = ownedRun(n.base, { id: n.sessionId, provider: n.provider, transcript: n.transcript });
  if (!d) return "";
  const st = parseState(d);
  if (runStatus(st) !== "IN_PROGRESS") return "";
  const section = (k) => clip((st._sections?.[k] || []).join(" / "), 400) || "(empty)";
  const open = parseDone(d).filter((c) => c.status !== "passed");
  return [
    `smart-long-run: the context was just compacted in the middle of the run "${path.basename(d)}" (IN_PROGRESS). Its files are in ${d}.`,
    progressLine(progress(d)),
    `In progress: ${section("in progress")}`,
    `Next step: ${section("next step")}`,
    `Open criteria: ${open.slice(0, 12).map((c) => `${c.id} ${clip(c.text, 90)}`).join(" | ") || "none"}${open.length > 12 ? ` | +${open.length - 12} more` : ""}`,
    "Before continuing, re-read STATE.md, DONE.md and PLAN.md there: they win over the summary. Do not redo steps recorded done.",
    `Keep this context small: hand steps to subagents (plan.mjs start) and run tests and builds through ${path.join(SCRIPTS_DIR, "quiet.mjs")}.`,
  ].join("\n");
}

export function answer(text) {
  return text ? JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: text } }) : "";
}

export function main() {
  let out = "";
  try {
    out = answer(decide(JSON.parse(fs.readFileSync(0, "utf8")) || {}, process.env, "claude-code"));
  } catch {
    out = "";
  }
  if (out) console.log(out);
  return 0;
}

if (isMain(import.meta.url)) process.exitCode = main();
