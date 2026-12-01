#!/usr/bin/env node
/**
 * PreToolUse hook on the subagent tool (Claude Code `Agent`/`Task`, Codex `spawn_agent`): every spawn of the
 * main session is written to LOG.md as `spawn (<class> → <model>): <steps> — <description>` — the line the
 * audit needs, written by the harness instead of remembered by the agent. In the essenzza-erp run the agent
 * logged its spawns until T3.12, then stopped: 64 of 102 subagents had no line (datasul-consult: 31 of 33).
 *
 * It also holds the model choice: a spawn whose class is known (the brief's "class implement", a `[mechanical]`
 * tag in the description, a verifier prompt) and that would run on a stronger model than `models.<class>` —
 * most often no `model` at all, i.e. the main session's model — is denied with the model to pass. Every
 * implement subagent of that run ran on opus; the rate limit ("usage limit, resets at …") stopped it twice.
 * An escalation is let through when the description or the prompt says so ("escalated from sonnet: …").
 *
 * Usage (installed by install-hook.sh):  node spawn-hook.mjs --env claude-code | codex  < payload
 *
 * Only for the session that owns an IN_PROGRESS run; a subagent's own spawns are left alone. Anything
 * unexpected lets the call through: a broken hook must never block the agent.
 * Node.js 18+, built-in modules only.
 */
import fs from "node:fs";
import path from "node:path";
import { projectRoot } from "./config_get.mjs";
import { normalize } from "./edit-guard.mjs";
import { CLASSES, models } from "./env.mjs";
import { isFile, isMain, readText } from "./lib.mjs";
import { frame, markSpawn, missingFrom } from "./inbox.mjs";
import { appendEntry } from "./log.mjs";
import { parseState, runStatus } from "./state.mjs";
import { findAllStateDirs, runOfSession } from "./statedir.mjs";
import { ownedRun } from "./stop-hook.mjs";

export const SPAWN_TOOLS = new Set(["Agent", "Task", "spawn_agent"]);
const RANK = { haiku: 1, "flash-lite": 1, sonnet: 2, flash: 2, opus: 3, pro: 3, fable: 4 };
const family = (m) => (String(m || "").toLowerCase().match(/fable|opus|sonnet|haiku|flash-lite|flash|pro/) || [null])[0];

/** The class a spawn declares: a [tag] or "class: x" in the description, the brief's "class x", a verifier prompt. */
export function classOf(input = {}) {
  const desc = String(input.description || input.name || "");
  const prompt = String(input.prompt || input.message || input.task || "").slice(0, 4000);
  // also a "[implement]" tag opening the brief (all-tests-green: every brief began with one, every spawn was logged unclassified)
  const tag = desc.match(new RegExp(`\\b(${CLASSES.join("|")})\\b`, "i")) || prompt.match(new RegExp(`\\bclass[:\\s]+(${CLASSES.join("|")})\\b`, "i")) ||
    prompt.match(new RegExp(`^\\s*\\[(${CLASSES.join("|")})\\]`, "i"));
  if (tag) return tag[1].toLowerCase();
  if (/\bverif(ier|ication|icador|ica[çc][aã]o)\b/i.test(desc) || /independent verifier|verificador independente/i.test(prompt)) return "verifier";
  return null;
}

/** Step ids (T4.1) named by the spawn, description first. */
export const stepIds = (input = {}) =>
  [...new Set(`${input.description || ""} ${String(input.prompt || input.message || "").slice(0, 4000)}`.match(/\bT\d+(?:\.\d+)+\b/g) || [])].slice(0, 12);

/** { log, deny } for a spawn of this run: the LOG title to write, and a deny reason when the model is too strong. */
export function judge(d, env, input = {}) {
  const cls = classOf(input);
  const given = String(input.model || "").trim();
  const ids = stepIds(input);
  const desc = String(input.description || input.name || "").replace(/\s+/g, " ").trim().slice(0, 120);
  const extra = ids.filter((x) => !new RegExp(`\\b${x.replaceAll(".", "\\.")}\\b`).test(desc)); // ids the description does not already name
  const title = `spawn (${cls || "unclassified"} → ${given || "inherit"}): ${[extra.join(" "), desc].filter(Boolean).join(" — ")}`;
  let deny = null;
  if (cls && cls !== "complex" && env === "claude-code") {
    const want = String(models(projectRoot(d), env)[cls]?.config || "");
    const escalated = /escalat|escalad/i.test(`${input.description || ""} ${String(input.prompt || "").slice(0, 600)}`);
    const wantRank = RANK[family(want)];
    // no model = the main session's model, the strongest in practice
    const givenRank = given ? RANK[family(given)] : Infinity;
    if (wantRank && givenRank > wantRank && !escalated) {
      deny = `smart-long-run: this ${cls} subagent would run on ${given || "the main session's model (no \`model\` passed)"}, ` +
        `but models.${cls} is ${want}. Spawn it again with model: "${want}" — a stronger model than the class needs burns ` +
        "the rate limit (the run then stalls until it resets). If a weaker one already failed at this task, say " +
        `"escalated from ${want}: <why>" in the description and spawn it again.`;
    }
  }
  return { title, deny, cls, ids };
}

/** The run this payload belongs to (same lookup as edit-guard), or null. */
function runOf(n) {
  const d = n.env === "claude-code"
    ? ownedRun(n.base, { id: n.sessionId, provider: "claude", transcript: n.transcript })
    : runOfSession(findAllStateDirs(n.base), n.sessionId);
  return d && runStatus(parseState(d)) === "IN_PROGRESS" ? d : null;
}

/** The same spawn line written a moment ago (the agent logged it by hand, or the call is retried). */
function recent(d, title) {
  const f = path.join(d, "LOG.md");
  if (!isFile(f)) return false;
  const tail = readText(f).split("\n").filter((l) => l.startsWith("## ")).slice(-8);
  const body = title.replace(/^spawn /, "");
  return tail.some((l) => l.includes(body));
}

export function decide(payload, environ = process.env, envFlag = null) {
  const n = normalize(payload, envFlag, environ);
  if (n.agent || !SPAWN_TOOLS.has(n.tool) || !n.sessionId) return null;
  const d = runOf(n);
  if (!d) return null;
  const j = judge(d, n.env, n.input);
  if (j.deny) {
    // no "(class → model)" here: the audit reads those as spawns that ran
    appendEntry(d, `spawn refused — ${j.cls} asked for ${n.input.model || "inherit"}, models.${j.cls} is weaker: ${j.ids.join(" ") || String(n.input.description || "").slice(0, 80)}`);
    return j.deny;
  }
  if (!recent(d, j.title)) appendEntry(d, j.title, "(logged by spawn-hook.mjs)");
  return null;
}

/**
 * Claude Code: the spawn's input with the user's dashboard notes (inbox.mjs) its prompt does not carry yet, or null.
 * plan.mjs briefs already carry them ([note nN] markers); this covers every other spawn. Never for the verifier:
 * it judges the contract, and a note is not part of it. Codex cannot change a spawn's input: there the briefs carry them.
 */
export function withNotes(payload, environ = process.env, envFlag = null) {
  const n = normalize(payload, envFlag, environ);
  if (n.agent || n.env !== "claude-code" || !SPAWN_TOOLS.has(n.tool) || !n.sessionId) return null;
  const d = runOf(n);
  if (!d || classOf(n.input) === "verifier") return null;
  const key = typeof n.input.prompt === "string" ? "prompt" : null;
  if (!key) return null;
  const list = missingFrom(d, n.input.prompt);
  if (!list.length) return null;
  markSpawn(d, list, n.sessionId);
  return { ...n.input, prompt: `${n.input.prompt}\n\n${frame(list)}` };
}

export function main(argv = process.argv.slice(2)) {
  const i = argv.indexOf("--env");
  const envFlag = i >= 0 && ["claude-code", "codex"].includes(argv[i + 1]) ? argv[i + 1] : null;
  let reason = null;
  let input = null;
  try {
    const payload = JSON.parse(fs.readFileSync(0, "utf8")) || {};
    reason = decide(payload, process.env, envFlag);
    if (!reason) {
      try {
        input = withNotes(payload, process.env, envFlag);
      } catch {
        input = null; // notes are additive: never block a spawn
      }
    }
  } catch {
    reason = null;
  }
  if (reason) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } }));
  else if (input) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow", updatedInput: input } }));
  return 0;
}

if (isMain(import.meta.url)) process.exitCode = main();
