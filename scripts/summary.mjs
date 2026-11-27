/** One summary of a run — shared by status.mjs and the stop hook. */
import path from "node:path";
import { get as cfgGet, projectRoot } from "./config_get.mjs";
import * as guard from "./guard.mjs";
import { isFile, readText } from "./lib.mjs";
import { progress } from "./plan.mjs";
import { parseDone, parseState, runStatus } from "./state.mjs";

function planDone(d) {
  const f = path.join(d, "PLAN.md");
  if (!isFile(f)) return 0;
  return (readText(f).match(/^\s*-\s*\[[xX]\]/gm) || []).length;
}

function planProgress(d) {
  try {
    return progress(d);
  } catch {
    return null; // the plan view is additive: never break status / the hook
  }
}

function integrity(d) {
  try {
    return guard.check(d);
  } catch {
    return null; // integrity checks are additive: never break status / the hook
  }
}

export function summarize(d, u = null) {
  const state = parseState(d);
  let stuckAt = parseInt(cfgGet("limits.max_failures_per_criterion", projectRoot(d), null) || 3, 10);
  if (Number.isNaN(stuckAt)) stuckAt = 3;
  const crits = parseDone(d);
  const counts = { pending: 0, passed: 0, failed: 0, disputed: 0 };
  for (const c of crits) counts[c.status] += 1;
  const sec = state._sections || {};
  return {
    dir: d,
    run: state.run || "",
    phase: state.phase || "?",
    status: runStatus(state),
    verification_round: state.verification_round || "?",
    max_rounds: state.max_rounds || "?",
    gate: state.gate || "?",
    criteria: counts,
    total: crits.length,
    open: crits.filter((c) => c.status === "pending" || c.status === "failed"),
    mode: state.mode || "?",
    stuck: crits.filter((c) => c.attempts >= stuckAt && c.status !== "passed"),
    stuck_at: stuckAt,
    provisional: crits.filter((c) => c.provisional).map((c) => c.id),
    plan_tasks_done: planDone(d),
    plan: planProgress(d),
    in_progress: (sec["in progress"] || []).join(" "),
    next_step: (sec["next step"] || []).join(" "),
    stop_reason: state.stop_reason || "",
    integrity: integrity(d),
    usage: u,
  };
}
