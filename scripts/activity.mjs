#!/usr/bin/env node
/**
 * What the agents of a run are doing: the tool calls, messages and subagent spawns read from the
 * transcripts of the sessions attached to the run (the same files usage.mjs counts tokens from).
 *
 * Usage:
 *   node activity.mjs [dir] [--limit 40] [--json]
 *
 * Read-only. Each provider in providers/ exports activity(file) → [{ts, kind, name, detail}]:
 *   kind  user (a message from the user) · say (the agent's text) · tool (a tool call) · spawn (a subagent)
 * Node.js 18+, built-in modules only.
 */
import path from "node:path";
import { isMain, parseArgs } from "./lib.mjs";
import { providerOf } from "./providers/index.mjs";
import { loadMeta } from "./session.mjs";
import { parseState } from "./state.mjs";
import { findStateDir } from "./statedir.mjs";
import { parseLocal } from "./usage.mjs";

export { describeTool, sayEvent, toolEvent } from "./providers/events.mjs";

const SID_RE = /^[A-Za-z0-9_\-]+$/;

/**
 * { agents: [{key, kind: 'main' | 'subagent', session, label, type, provider, events, last, count, state}] }
 * Events are newest last, limited to `limit` per agent, since the run started.
 * state: active (an event in the last 90 s) · done (a subagent that answered, or any agent once the run ended) · idle
 */
export function agentState(a, { now = Date.now(), runOver = false } = {}) {
  const last = a.events[a.events.length - 1];
  if (runOver && a.kind !== "main") return "done";
  if (a.kind !== "main" && last?.kind === "say" && (last.final || now - last.ts > 120_000)) return "done";
  if (a.last && now - a.last < 90_000) return "active";
  return runOver ? "done" : "idle";
}

export function collect(d, { limit = 60, now = Date.now() } = {}) {
  const meta = loadMeta(d);
  const runOver = String(parseState(d).status || "").toUpperCase() !== "IN_PROGRESS";
  const started = parseLocal(parseState(d).started)?.getTime() || 0;
  const agents = [];
  const seen = new Set();
  for (const s of meta.sessions || []) {
    if (!SID_RE.test(String(s.id ?? ""))) continue;
    const provider = providerOf(s);
    if (typeof provider.activity !== "function") continue;
    let files = [];
    try {
      files = provider.locate(s);
    } catch {
      files = [];
    }
    for (const f of files) {
      if (seen.has(f.file)) continue;
      seen.add(f.file);
      let events = [];
      try {
        events = provider.activity(f.file).filter((e) => !started || e.ts >= started);
      } catch {
        events = [];
      }
      events.sort((x, y) => x.ts - y.ts);
      const id = f.info?.id || "";
      agents.push({
        key: `${s.id}:${id || "main"}`,
        kind: f.kind,
        session: s.id,
        id,
        label: f.kind === "main" ? `main · ${provider.name}` : f.info?.description || `subagent ${id.slice(0, 8)}`,
        type: f.info?.type || "",
        provider: provider.name,
        count: events.length,
        last: events.length ? events[events.length - 1].ts : null,
        events: events.slice(-limit),
      });
      agents[agents.length - 1].state = agentState({ kind: f.kind, events, last: agents[agents.length - 1].last }, { now, runOver });
    }
  }
  return { agents };
}

function main(argv) {
  let a;
  let pos;
  try {
    ({ opts: a, positionals: pos } = parseArgs(argv, {
      "--limit": { name: "limit", type: "string" },
      "--json": { name: "json", type: "bool" },
    }));
  } catch (e) {
    console.error(`activity.mjs: ${e.message}`);
    return 2;
  }
  const d = findStateDir(pos[0] || process.cwd());
  if (!d) {
    console.log("no long-run state (.longrun/…/STATE.md) here or above");
    return 1;
  }
  const limit = Math.max(1, parseInt(a.limit || "40", 10) || 40);
  const r = collect(d, { limit });
  if (a.json) {
    console.log(JSON.stringify(r, null, 2));
    return 0;
  }
  if (!r.agents.length) console.log(`${path.basename(d)}: no transcript of an attached session found (session.mjs show)`);
  for (const ag of r.agents) {
    console.log(`\n${ag.kind === "main" ? "●" : "◆"} ${ag.label}${ag.type ? ` [${ag.type}]` : ""} — ${ag.state} · ${ag.count} event(s)`);
    for (const e of ag.events) {
      const t = new Date(e.ts).toTimeString().slice(0, 8);
      console.log(`  ${t}  ${e.kind.padEnd(5)} ${e.kind === "tool" || e.kind === "spawn" ? e.name + "  " : ""}${e.detail}`);
    }
  }
  return 0;
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
