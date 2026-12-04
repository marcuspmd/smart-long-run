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
import { markStarted } from "./plan.mjs";
import { parseState, runStatus } from "./state.mjs";
import { findAllStateDirs, runOfSession } from "./statedir.mjs";
import { ownedRun } from "./stop-hook.mjs";
import { openRound } from "./verify.mjs";
import { verifierModel } from "./verifier-model.mjs";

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

/** Step ids named by the description/name only (D41): ids met in the prompt never reach the LOG, the dedup or the refusal. */
export const descIds = (input = {}) =>
  [...new Set(`${input.description || ""} ${input.name || ""}`.match(/\bT\d+(?:\.\d+)+\b/g) || [])].slice(0, 12);

/** { log, deny } for a spawn of this run: the LOG title to write, and a deny reason when the model is too strong. */
export function judge(d, env, input = {}) {
  const cls = classOf(input);
  const given = String(input.model || "").trim();
  const ids = descIds(input);
  const desc = String(input.description || input.name || "").replace(/\s+/g, " ").trim().slice(0, 120);
  const extra = ids.filter((x) => !new RegExp(`\\b${x.replaceAll(".", "\\.")}\\b`).test(desc)); // ids the description does not already name
  const title = `spawn (${cls || "unclassified"} → ${given || "inherit"}): ${[extra.join(" "), desc].filter(Boolean).join(" — ")}`;
  let deny = null;
  const match = cls === "verifier" && env === "claude-code" && String(models(projectRoot(d), env).verifier?.config || "") === "match";
  if (match) {
    // the round's own scope (frozen when it opened), else every criterion
    let ids = null;
    try {
      ids = JSON.parse(fs.readFileSync(path.join(d, "verification", "pending.json"), "utf8")).judge || null;
    } catch {
      ids = null;
    }
    const v = verifierModel(d, ids);
    const wantRank = RANK[family(v.model)];
    const givenRank = given ? RANK[family(given)] : Infinity;
    const escalated = /escalat|escalad/i.test(`${input.description || ""} ${String(input.prompt || "").slice(0, 600)}`);
    if (wantRank && givenRank < wantRank) {
      deny = `smart-long-run: this verifier would run on ${given}, weaker than the work it judges (${v.why}) — the verifier is never weaker than the work. ` +
        `Spawn it again with model: "${v.model}".`;
    } else if (wantRank && givenRank > wantRank && !escalated) {
      deny = `smart-long-run: this verifier would run on ${given || "the main session's model (no \`model\` passed)"}, but the work it judges ` +
        `was done on ${v.model} (${v.why}). Spawn it again with model: "${v.model}" — models.verifier is match. ` +
        `If a ${v.model} verifier already failed at it, say "escalated from ${v.model}: <why>" in the description.`;
    }
  } else if (cls && cls !== "complex" && env === "claude-code") {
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

const RECENT_MS = 10 * 60_000;
const ENTRY_RE = /^## (\d{4}-\d\d-\d\d) (\d\d:\d\d) — (.*)$/;
const idsIn = (t) => t.match(/\bT\d+(?:\.\d+)+\b/g) || [];

/** `spawn …` entries of LOG.md: { ms, title, hook } — `hook`: written by this hook. Refused spawns never ran: left out. */
function spawnEntries(d) {
  const f = path.join(d, "LOG.md");
  if (!isFile(f)) return [];
  const out = [];
  let last = null;
  for (const l of readText(f).split("\n")) {
    const m = l.match(ENTRY_RE);
    if (m) {
      last = /^spawn\b/.test(m[3]) && !/^spawn refused\b/.test(m[3]) ? { ms: new Date(`${m[1]}T${m[2]}`).getTime(), title: m[3], hook: false } : null;
      if (last) out.push(last);
    } else if (last && /logged by spawn-hook/.test(l)) last.hook = true;
  }
  return out;
}

/** `(class → model)` of a spawn title; cls null when unclassified. */
const clsModel = (t) => {
  const m = t.match(/^spawn \(([\w-]+) → ([^)]*)\)/);
  return m && m[1] !== "unclassified" ? { cls: m[1], model: m[2] } : { cls: null, model: null };
};

/**
 * The entries that are this same spawn written a moment ago: the same description, or — within the last 10 minutes —
 * an entry (the agent's own, even without a class) naming every step this one names, when it is unclassified or has
 * this spawn's class and model (an escalation to another model is a new spawn).
 */
function recentMatches(d, title, ids = []) {
  const body = title.replace(/^spawn /, "");
  const me = clsModel(title);
  const tail = spawnEntries(d).slice(-8);
  const now = Date.now();
  return tail.filter((e) => {
    if (e.title.includes(body)) return true;
    const o = clsModel(e.title);
    const comparable = !o.cls || (o.cls === me.cls && o.model === me.model);
    return comparable && ids.length > 0 && now - e.ms <= RECENT_MS && ids.every((x) => idsIn(e.title).includes(x));
  });
}
const recent = (d, title, ids = []) => recentMatches(d, title, ids).length > 0;

/**
 * Round number when a verifier is launched while a round is already open and a real verifier already started in it
 * (D10), else null. A verifier entry the agent logged by hand for this very spawn (`matched`) is not an earlier launch.
 */
function secondVerifier(d, cls, matched = []) {
  if (cls !== "verifier") return null;
  const round = openRound(d);
  if (!round) return null;
  const since = new Date(round.started).getTime() - 60_000; // LOG times have minute precision
  const earlier = spawnEntries(d).filter((e) => e.ms >= since && /^spawn \(verifier\b/.test(e.title));
  if (!earlier.some((e) => e.hook || !matched.some((m) => m.ms === e.ms && m.title === e.title))) return null;
  return Number(parseState(d).verification_round || 0) + 1;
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
  let title = j.title;
  const matched = recentMatches(d, j.title, j.ids);
  const dup = matched.length > 0;
  const second = secondVerifier(d, j.cls, matched);
  if (second) title += ` — second verifier for round ${second}`;
  let started = [];
  try {
    // only ids the description (or name) names: an id met in the prompt (an example) must not start a step
    // only a spawn that works a step starts it: not a verifier (judges the contract), not explore, not unclassified
    if (["implement", "mechanical", "complex"].includes(j.cls)) started = markStarted(d, stepIds({ description: `${n.input.description || ""} ${n.input.name || ""}` }), "subagent");
  } catch {
    started = [];
  }
  if (!dup || second || started.length) {
    const body = ["(logged by spawn-hook.mjs)", started.length ? `started: ${started.join(" ")}` : ""].filter(Boolean).join("\n");
    if (!dup || second) appendEntry(d, title, body);
    else appendEntry(d, `steps started by a spawn: ${started.join(" ")}`, "started: " + started.join(" "));
  }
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
