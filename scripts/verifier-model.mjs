#!/usr/bin/env node
/**
 * The verifier's model when `models.verifier` is `match` (the default in Claude Code and Gemini CLI): the strongest
 * model that did the work the round judges, never below `models.implement`.
 *
 * Why: the verifier was always opus — 78 verifiers, 2,527 requests, 269M tokens of context over 20 runs — while
 * most of the work it judged was done by sonnet subagents. "Never weaker than the model that did the work" holds
 * per round: a round that judges only sonnet work runs on sonnet (docs/specs/speed-and-cost.md).
 *
 * Who did the work: the plan steps of the judged criteria. A subagent step counts with the model its transcript
 * shows (plan.mjs attribute); a main-session step with the main session's model, only when it changed files (its
 * `done:` record lists files). Nothing known → `models.complex`. An explicit model in models.verifier wins.
 *
 * Usage: node verifier-model.mjs [state dir] [D1 D2 …]
 * Node.js 18+, built-in modules only.
 */
import { get as cfgGet, projectRoot } from "./config_get.mjs";
import { models, resolveEnvironment } from "./env.mjs";
import { isMain } from "./lib.mjs";
import { attribute } from "./plan.mjs";
import { parseDone, parsePlan } from "./state.mjs";
import { findStateDir } from "./statedir.mjs";
import { measure } from "./usage.mjs";

export const RANK = { haiku: 1, "flash-lite": 1, sonnet: 2, flash: 2, opus: 3, pro: 3, fable: 4 };
export const family = (m) => (String(m || "").toLowerCase().match(/fable|opus|sonnet|haiku|flash-lite|flash|pro/) || [null])[0];
const MATCH = new Set(["match", "auto", ""]);
const changedFiles = (done) => {
  const m = String(done || "").match(/·\s*(?:files|arquivos):\s*(.+)$/i);
  return !!m && !/^(none|nenhum)\b/i.test(m[1].trim());
};

/** {model, why, match}: the verifier's model for the criteria `ids` (all when empty). */
export function verifierModel(d, ids = null) {
  const root = projectRoot(d);
  const [env] = resolveEnvironment(root);
  const mdl = models(root, env);
  const own = String(cfgGet(`models.${env}.verifier`, root, "") || cfgGet("models.verifier", root, "") || "").trim().toLowerCase();
  if (!MATCH.has(own) && own !== "inherit") return { model: mdl.verifier.config, why: "models.verifier", match: false };
  if (!["claude-code", "gemini-cli"].includes(env) || own === "inherit") return { model: mdl.verifier.config === "match" ? mdl.complex.config : mdl.verifier.config, why: `models.verifier (${env})`, match: false };
  const floor = mdl.implement.config;
  const top = mdl.complex.config;
  const want = new Set((ids?.length ? ids : parseDone(d).map((c) => c.id)).map((x) => String(x).toUpperCase()));
  const steps = parsePlan(d).tasks.filter((t) => t.criteria.some((c) => want.has(c)) && t.status !== "pending");
  if (!steps.length) return { model: top, why: "no plan step found for the judged criteria — models.complex", match: true };
  let u;
  try {
    u = measure(d);
  } catch {
    u = null;
  }
  if (!u || u.source !== "transcripts") return { model: top, why: "no transcript to see who did the work — models.complex", match: true };
  const att = attribute(d, u).steps;
  const mainModel = family(u.mains?.[0]?.model);
  let best = floor;
  const who = [];
  for (const t of steps) {
    let f = null;
    if (/subagent/i.test(t.by || "")) f = family(att.get(t.id)?.model);
    else if (changedFiles(t.done)) f = mainModel;
    else continue; // a main-session step that changed nothing (a check) did no work to judge
    if (!f) return { model: top, why: `${t.id}: its model is unknown — models.complex`, match: true };
    who.push(`${t.id} ${f}`);
    if ((RANK[f] || 0) > (RANK[family(best)] || 0)) best = f;
  }
  return { model: best, why: who.length ? `work by ${who.join(", ")}; floor ${floor}` : `no work recorded; floor ${floor}`, match: true };
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2);
  const d = findStateDir(args.find((x) => !/^D\d+$/i.test(x)) || process.cwd());
  if (!d) {
    console.log("no long-run state here");
    process.exitCode = 1;
  } else {
    const v = verifierModel(d, args.filter((x) => /^D\d+$/i.test(x)));
    console.log(`verifier model: ${v.model} (${v.why})`);
  }
}
