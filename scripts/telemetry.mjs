#!/usr/bin/env node
/**
 * Decision log helper for smart-long-run: one consistent LOG.md entry per decision.
 *
 * LOG.md is the run's only diary. This script appends a decision with its rationale and
 * evidence in a fixed shape, and lists the decisions already there (there is no separate
 * telemetry file — it duplicated the log).
 *
 * Usage:
 *   node telemetry.mjs <dir> --decision "Use SQLite" --rationale "No external dependency" [--evidence "..."]
 *   node telemetry.mjs <dir> --event gate_decision --decision "Approved with 3h budget" --rationale "User accepted"
 *   node telemetry.mjs <dir> --list | --decisions [--json]      the decisions recorded in LOG.md
 *
 * Other flags: --meta key=value ... · --json
 * Entry written:
 *   ## 2026-11-26 10:15 — DECISION [gate_decision]: Approved with 3h budget
 *   Rationale: User accepted
 *   Evidence: …
 *   Meta: source=grill-me
 */
import fs from "node:fs";
import path from "node:path";
import { resolvePath } from "./config_get.mjs";
import { fmtLocal, isFile, isMain, parseArgs, readText } from "./lib.mjs";
import { parseState } from "./state.mjs";
import { findStateDir } from "./statedir.mjs";

const HEAD_RE = /^## (\d{4}-\d{2}-\d{2} \d{2}:\d{2}) — DECISION(?: \[([^\]]*)\])?: (.*)$/;
const oneLine = (s) => String(s || "").replace(/\s*\n\s*/g, " ").trim();

/** Appends a decision entry to <state_dir>/LOG.md. Returns the entry. */
export function recordEvent({ stateDir, event = "decision", decision = "", rationale = "", evidence = "", metadata = {} }) {
  stateDir = resolvePath(stateDir);
  fs.mkdirSync(stateDir, { recursive: true });
  const state = parseState(stateDir);
  const entry = {
    timestamp: fmtLocal(),
    run: state.run || "unknown",
    phase: state.phase || "unknown",
    event: event || "decision",
    decision: oneLine(decision),
    rationale: oneLine(rationale),
    evidence: oneLine(evidence),
    metadata: metadata || {},
  };
  if (!entry.decision) return entry; // nothing to say: the log only keeps decisions
  let text = `\n## ${entry.timestamp} — DECISION [${entry.event}]: ${entry.decision}\n`;
  if (entry.rationale) text += `Rationale: ${entry.rationale}\n`;
  if (entry.evidence) text += `Evidence: ${entry.evidence}\n`;
  const meta = Object.entries(entry.metadata).map(([k, v]) => `${k}=${oneLine(v)}`).join(", ");
  if (meta) text += `Meta: ${meta}\n`;
  fs.appendFileSync(path.join(stateDir, "LOG.md"), text, "utf8");
  return entry;
}

/** The decision entries of LOG.md, oldest first. */
export function readEvents(stateDir) {
  const f = path.join(resolvePath(stateDir), "LOG.md");
  if (!isFile(f)) return [];
  const events = [];
  let cur = null;
  for (const line of readText(f).split(/\r?\n/)) {
    const m = line.match(HEAD_RE);
    if (m) {
      cur = { timestamp: m[1], event: m[2] || "decision", decision: m[3], rationale: "", evidence: "", metadata: {} };
      events.push(cur);
    } else if (line.startsWith("## ")) cur = null;
    else if (!cur) continue;
    else if (line.startsWith("Rationale: ")) cur.rationale = line.slice(11);
    else if (line.startsWith("Evidence: ")) cur.evidence = line.slice(10);
    else if (line.startsWith("Meta: ")) {
      for (const part of line.slice(6).split(", ")) {
        const i = part.indexOf("=");
        if (i > 0) cur.metadata[part.slice(0, i)] = part.slice(i + 1);
      }
    }
  }
  return events;
}

export function formatHuman(events) {
  if (!events.length) return "No decisions recorded in LOG.md.";
  const out = [];
  for (const e of events) {
    out.push(`[${e.timestamp}] ${String(e.event).toUpperCase()} -> ${e.decision}`);
    if (e.rationale) out.push(`  Rationale: ${e.rationale}`);
    if (e.evidence) out.push(`  Evidence:  ${e.evidence}`);
  }
  return out.join("\n");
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
      "--no-log": { name: "no_log", type: "bool" }, // accepted for older callers; there is nothing else to write to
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
    console.log(a.json ? JSON.stringify(events, null, 2) : formatHuman(events));
  } else if (a.no_log || !a.decision) {
    console.log("[log] nothing recorded: pass --decision \"...\" (with --rationale / --evidence)");
  } else {
    const metadata = {};
    for (const m of a.meta) {
      const i = m.indexOf("=");
      if (i >= 0) metadata[m.slice(0, i).trim()] = m.slice(i + 1).trim();
    }
    const entry = recordEvent({ stateDir: resolved, event: a.event, decision: a.decision, rationale: a.rationale,
      evidence: a.evidence, metadata });
    console.log(a.json ? JSON.stringify(entry) : `[log] Recorded ${entry.event} in ${path.join(resolved, "LOG.md")}`);
  }
}
