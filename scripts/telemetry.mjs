#!/usr/bin/env node
/**
 * Telemetry and decision recording for smart-long-run.
 *
 * Records structured lifecycle events, decisions, rationales, and evidence
 * to <state_dir>/telemetry.jsonl and optionally appends to LOG.md.
 *
 * Usage:
 *   # Record a decision with its rationale and evidence:
 *   node telemetry.mjs <dir> --event decision --decision "Use SQLite" --rationale "No external dependency" --evidence "..."
 *
 *   # Record a gate decision:
 *   node telemetry.mjs <dir> --event gate_decision --decision "Approved with 3h budget" --rationale "User accepted"
 *
 *   # List all telemetry events:
 *   node telemetry.mjs <dir> --list
 *
 *   # List decisions only:
 *   node telemetry.mjs <dir> --decisions
 *
 * Other flags: --meta key=value ... · --no-log (skip LOG.md) · --json
 */
import fs from "node:fs";
import path from "node:path";
import { resolvePath } from "./config_get.mjs";
import { fmtLocal, isFile, isMain, parseArgs, readText } from "./lib.mjs";
import { findStateDir } from "./statedir.mjs";

/** [run_slug, phase] from STATE.md if available. */
function readRunInfo(stateDir) {
  let run = "unknown";
  let phase = "unknown";
  const f = path.join(stateDir, "STATE.md");
  if (isFile(f)) {
    try {
      for (const line of readText(f).split(/\r?\n/)) {
        if (line.startsWith("run:")) run = line.slice(4).trim();
        else if (line.startsWith("phase:")) phase = line.slice(6).trim();
      }
    } catch {
      /* ignore */
    }
  }
  return [run, phase];
}

/** Appends an event to <state_dir>/telemetry.jsonl and, when there is a decision, to LOG.md. */
export function recordEvent({ stateDir, event, decision = "", rationale = "", evidence = "", metadata = {}, logToMd = true }) {
  stateDir = resolvePath(stateDir);
  fs.mkdirSync(stateDir, { recursive: true });
  const [run, phase] = readRunInfo(stateDir);
  const entry = {
    timestamp: new Date().toISOString(),
    run,
    phase,
    event,
    decision: decision || "",
    rationale: rationale || "",
    evidence: evidence || "",
    metadata: metadata || {},
  };
  fs.appendFileSync(path.join(stateDir, "telemetry.jsonl"), JSON.stringify(entry) + "\n", "utf8");

  if (logToMd && decision) {
    const title = event ? `DECISION [${event}]` : "DECISION";
    let text = `\n## ${fmtLocal()} — ${title}: ${decision}\n`;
    if (rationale) text += `Rationale: ${rationale}\n`;
    if (evidence) text += `Evidence: ${evidence}\n`;
    try {
      fs.appendFileSync(path.join(stateDir, "LOG.md"), text, "utf8");
    } catch {
      /* ignore */
    }
  }
  return entry;
}

export function readEvents(stateDir) {
  const f = path.join(resolvePath(stateDir), "telemetry.jsonl");
  if (!isFile(f)) return [];
  const events = [];
  for (const line of readText(f).split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      events.push(JSON.parse(line));
    } catch {
      /* skip */
    }
  }
  return events;
}

export function formatHuman(events, decisionsOnly = false) {
  if (!events.length) return "No telemetry events recorded.";
  const out = [];
  for (const e of events) {
    if (decisionsOnly && !e.decision) continue;
    const ts = String(e.timestamp || "").slice(0, 19).replace("T", " ");
    let header = `[${ts}] (${e.phase || ""}) ${String(e.event || "event").toUpperCase()}`;
    if (e.decision) header += ` -> ${e.decision}`;
    out.push(header);
    if (e.rationale) out.push(`  Rationale: ${e.rationale}`);
    if (e.evidence) out.push(`  Evidence:  ${e.evidence}`);
  }
  return out.length ? out.join("\n") : "No matching decisions found.";
}

if (isMain(import.meta.url)) {
  let a;
  let positionals;
  try {
    ({ opts: a, positionals } = parseArgs(process.argv.slice(2), {
      "--event": { name: "event", type: "string", default: "decision" },
      "-e": { name: "event", type: "string" },
      "--decision": { name: "decision", type: "string" },
      "-d": { name: "decision", type: "string" },
      "--rationale": { name: "rationale", type: "string" },
      "-r": { name: "rationale", type: "string" },
      "--evidence": { name: "evidence", type: "string" },
      "--meta": { name: "meta", type: "rest" },
      "--no-log": { name: "no_log", type: "bool" },
      "--list": { name: "list", type: "bool" },
      "-l": { name: "list", type: "bool" },
      "--decisions": { name: "decisions", type: "bool" },
      "--json": { name: "json", type: "bool" },
    }));
  } catch (e) {
    console.error(`telemetry.mjs: ${e.message}`);
    process.exit(2);
  }
  const arg = positionals[0] || ".";
  const resolved = findStateDir(arg) || resolvePath(arg);

  if (a.list || a.decisions) {
    const events = readEvents(resolved);
    console.log(a.json ? JSON.stringify(events, null, 2) : formatHuman(events, a.decisions));
  } else {
    const metadata = {};
    for (const m of a.meta) {
      const i = m.indexOf("=");
      if (i >= 0) metadata[m.slice(0, i).trim()] = m.slice(i + 1).trim();
    }
    const entry = recordEvent({ stateDir: resolved, event: a.event, decision: a.decision, rationale: a.rationale,
      evidence: a.evidence, metadata, logToMd: !a.no_log });
    console.log(a.json ? JSON.stringify(entry) : `[telemetry] Recorded ${entry.event} in ${resolved}/telemetry.jsonl`);
  }
}
