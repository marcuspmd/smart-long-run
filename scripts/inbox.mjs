#!/usr/bin/env node
/**
 * Notes from the user to a run in progress — what they remembered after the run left: written in the dashboard,
 * delivered to the agent without interrupting it.
 *
 * A note is extra context, never a contract change: the agent applies it under the scope rules (needed and inside
 * SPEC → do it and log it; nice to have → SPEC "Out-of-scope ideas"); a note that contradicts an approved criterion
 * or REQUEST.md is logged, the contract is followed and the note goes to the report as a follow-up request.
 *
 * Store: <state>/inbox.jsonl, append-only, machine-written (the dashboard server and the hooks never rewrite it):
 *   {"type":"note","id":"n1","at":"…","text":"…"}
 *   {"type":"cancel","id":"n1","at":"…"}
 *   {"type":"delivered","id":"n1","at":"…","via":"hook|plan|spawn","session":"<id>"}
 *
 * Delivery is per session: a note is pending for a main session until it was delivered to *that* session (via hook
 * or plan). A new session attached to the same run (after /clear, on resume) gets every note not cancelled, once.
 * `spawn` deliveries only record that a subagent brief carried it. Notes are delivered only while the run is
 * IN_PROGRESS; one written while it is WAITING_USER or PAUSED waits until the run continues. A note is never an
 * answer to a question the agent asked: that answer is given in the session.
 *
 * Paths that deliver: inbox-hook.mjs (PostToolUse, seconds), stop-hook.mjs (end of a turn it prolongs),
 * plan.mjs start/done (every agent), the briefs plan.mjs prints and spawn-hook.mjs (subagents).
 *
 * Usage:
 *   node inbox.mjs [dir] add "<text>"      add a note (what the dashboard does)
 *   node inbox.mjs [dir] list [--json]     every note and where it went
 *   node inbox.mjs [dir] cancel n2         cancel a note no main session has received yet
 * Node.js 18+, built-in modules only.
 */
import fs from "node:fs";
import path from "node:path";
import { isFile, isMain, isoLocal, readText } from "./lib.mjs";
import { appendEntry } from "./log.mjs";
import { parseState, runStatus } from "./state.mjs";
import { findStateDir } from "./statedir.mjs";

export const INBOX = "inbox.jsonl";
export const MAX_TEXT = 4000;
/** Run statuses that accept a note: delivered now (IN_PROGRESS) or when the run continues. */
export const ACCEPTS = new Set(["IN_PROGRESS", "WAITING_USER", "PAUSED"]);
const MAIN_VIA = new Set(["hook", "plan"]);
const marker = (id) => `[note ${id}]`;

const file = (d) => path.join(d, INBOX);

/** Every event of the inbox, in order; broken lines are skipped. */
export function events(d) {
  const f = file(d);
  if (!isFile(f)) return [];
  const out = [];
  for (const line of readText(f).split("\n")) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line);
      if (e && typeof e === "object" && typeof e.id === "string") out.push(e);
    } catch {
      /* a half-written line: skip it */
    }
  }
  return out;
}

const append = (d, e) => fs.appendFileSync(file(d), JSON.stringify(e) + "\n", "utf8");

/** [{id, at, text, cancelled, deliveries: [{at, via, session}], delivered: first main delivery or null}] */
export function notes(d) {
  const byId = new Map();
  for (const e of events(d)) {
    if (e.type === "note" && !byId.has(e.id)) byId.set(e.id, { id: e.id, at: e.at, text: String(e.text || ""), cancelled: null, deliveries: [] });
    const n = byId.get(e.id);
    if (!n) continue;
    if (e.type === "cancel") n.cancelled = n.cancelled || e.at;
    if (e.type === "delivered") n.deliveries.push({ at: e.at, via: e.via, session: e.session ?? null });
  }
  const out = [...byId.values()];
  for (const n of out) n.delivered = n.deliveries.find((x) => MAIN_VIA.has(x.via)) || null;
  return out;
}

/** Add a note. Throws on an empty or too long text, or a run that does not take notes. */
export function add(d, text, { now = new Date() } = {}) {
  const t = String(text ?? "").replace(/\r\n/g, "\n").trim();
  if (!t) throw new Error("empty note");
  if (t.length > MAX_TEXT) throw new Error(`note longer than ${MAX_TEXT} characters`);
  const status = runStatus(parseState(d));
  if (!ACCEPTS.has(status)) throw new Error(`the run is ${status}: notes go to a run in progress, waiting or paused — for a finished run, ask in the session (a follow-up)`);
  const ids = events(d).filter((e) => e.type === "note").map((e) => parseInt(String(e.id).slice(1), 10) || 0);
  const id = `n${(ids.length ? Math.max(...ids) : 0) + 1}`;
  const note = { type: "note", id, at: isoLocal(now), text: t };
  append(d, note);
  return { id, at: note.at, text: t };
}

/** Cancel a note no main session has received. Throws otherwise. */
export function cancel(d, id, { now = new Date() } = {}) {
  const n = notes(d).find((x) => x.id === id);
  if (!n) throw new Error(`no note ${id}`);
  if (n.cancelled) return false;
  if (n.delivered) throw new Error(`${id} was already delivered to the agent — it can no longer be taken back`);
  append(d, { type: "cancel", id, at: isoLocal(now) });
  return true;
}

/** Notes not cancelled and not yet delivered to this main session (unknown session: not delivered to any). */
export function pending(d, session = null) {
  const key = session || null;
  return notes(d).filter((n) => !n.cancelled &&
    !n.deliveries.some((x) => MAIN_VIA.has(x.via) && (key === null || (x.session ?? null) === key)));
}

/** Notes a subagent brief should carry: every one not cancelled. */
export const active = (d) => notes(d).filter((n) => !n.cancelled);

const RULES = "Extra context — it does not change the approved contract. Apply it under the scope rules (needed and inside SPEC: " +
  "do it and log it; nice to have: SPEC \"Out-of-scope ideas\"). If it contradicts an approved criterion or REQUEST.md, follow the " +
  "contract and leave it for the report as a follow-up request. Either way record what you did with it: " +
  "`log.mjs \"note <id> handled: applied | out of scope | follow-up — <why>\"`.";

const quote = (t) => t.split("\n").map((l) => `> ${l}`).join("\n");

/** The text that tells the main session about these notes. */
export function frame(list) {
  if (!list.length) return "";
  return [`smart-long-run: ${list.length === 1 ? "a note" : `${list.length} notes`} from the user, written in the dashboard while the run was going. ${RULES}`,
    ...list.map((n) => `${marker(n.id)} (${String(n.at).slice(11, 16)})\n${quote(n.text)}`)].join("\n\n");
}

/** The lines a subagent brief carries (empty when there are none). */
export function briefLines(d) {
  const list = active(d);
  if (!list.length) return [];
  return ["Notes from the user (extra context for the whole run — they do not change the criteria above):",
    ...list.map((n) => `  ${marker(n.id)} ${n.text.replace(/\s*\n\s*/g, " / ")}`)];
}

/** Notes this prompt does not already carry (looks for their [note nN] marker). */
export function missingFrom(d, prompt) {
  const p = String(prompt || "");
  return active(d).filter((n) => !p.includes(marker(n.id)));
}

/** Record that these notes reached a subagent brief. */
export function markSpawn(d, list, session = null, { now = new Date() } = {}) {
  for (const n of list) append(d, { type: "delivered", id: n.id, at: isoLocal(now), via: "spawn", session });
}

/**
 * Deliver the pending notes of this session: records them, logs each one once per session and returns the text for
 * the agent ("" when there is nothing, or the run is not IN_PROGRESS).
 */
export function deliver(d, session, via, { now = new Date() } = {}) {
  if (runStatus(parseState(d)) !== "IN_PROGRESS") return "";
  const list = pending(d, session);
  if (!list.length) return "";
  for (const n of list) {
    append(d, { type: "delivered", id: n.id, at: isoLocal(now), via, session: session || null });
    appendEntry(d, `note ${n.id} from the user (dashboard) — delivered via ${via}`, quote(n.text));
  }
  return frame(list);
}

/** What LOG.md says the agent did with each note: id → the "note nN handled: …" title. */
export function handled(d) {
  const f = path.join(d, "LOG.md");
  const out = new Map();
  if (!isFile(f)) return out;
  for (const m of readText(f).matchAll(/^##\s+\S+\s+\S+\s+—\s+note (n\d+) handled:?\s*(.*)$/gim)) out.set(m[1], m[2].trim());
  return out;
}

/** The report's "Notes from the user" section, or "" when the run has none. */
export function markdown(d) {
  const list = active(d);
  if (!list.length) return "";
  const done = handled(d);
  const out = ["## Notes from the user", ""];
  for (const n of list) {
    const where = n.delivered ? `delivered ${String(n.delivered.at).slice(0, 16).replace("T", " ")} via ${n.delivered.via}`
      : n.deliveries.length ? "only reached subagent briefs" : "not delivered (the run did not continue after it)";
    out.push(`- **${n.id}** (${String(n.at).slice(0, 16).replace("T", " ")}) — ${n.text.replace(/\s*\n\s*/g, " / ")}`,
      `  - ${where} · ${done.has(n.id) ? `handled: ${done.get(n.id)}` : "no \"note handled\" entry in LOG.md"}`);
  }
  return out.join("\n");
}

function main(argv) {
  const [first, ...rest] = argv;
  const cmds = new Set(["add", "list", "cancel"]);
  const dirArg = cmds.has(first) ? null : first;
  const args = cmds.has(first) ? argv : rest;
  const cmd = args[0];
  const d = findStateDir(dirArg || process.cwd());
  if (!d) {
    console.error("no long-run state (.longrun/…/STATE.md) here or above");
    return 1;
  }
  try {
    if (cmd === "add") {
      const n = add(d, args.slice(1).join(" "));
      console.log(`[inbox] ${n.id} added — the agent gets it at its next step${runStatus(parseState(d)) === "IN_PROGRESS" ? "" : " once the run continues"}`);
      return 0;
    }
    if (cmd === "cancel") {
      console.log(cancel(d, args[1]) ? `[inbox] ${args[1]} cancelled` : `[inbox] ${args[1]} was already cancelled`);
      return 0;
    }
    if (cmd === "list") {
      const list = notes(d);
      if (args.includes("--json")) console.log(JSON.stringify(list, null, 2));
      else if (!list.length) console.log("[inbox] no notes");
      else {
        for (const n of list) {
          const st = n.cancelled ? "cancelled" : n.delivered ? `delivered via ${n.delivered.via}` : "pending";
          console.log(`${n.id}  ${String(n.at).slice(11, 16)}  ${st.padEnd(18)} ${n.text.replace(/\s*\n\s*/g, " / ")}`);
        }
      }
      return 0;
    }
  } catch (e) {
    console.error(`inbox.mjs: ${e.message}`);
    return 1;
  }
  console.error("usage: node inbox.mjs [dir] add \"<text>\" | list [--json] | cancel <id>");
  return 2;
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
