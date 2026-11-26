#!/usr/bin/env node
/**
 * Which agent session owns a smart-long-run run.
 *
 * A run belongs to the sessions listed in <state dir>/usage.json. Only those sessions are held
 * by the stop hook and counted by usage.mjs — any other session in the same project is left
 * alone, so parallel runs and unrelated work never collide.
 *
 * Usage:
 *   node session.mjs attach [dir]            attach the current session to the run (new-run.sh does it;
 *                                            run it again when a new session resumes the run)
 *   node session.mjs attach [dir] --session <provider>:<id>
 *   node session.mjs show [dir] [--json]     sessions and pending claims of the run
 *   node session.mjs whoami                  the session this shell belongs to, when the agent exports it
 *
 * The session id comes from the agent's environment: CLAUDE_CODE_SESSION_ID (Claude Code),
 * ANTIGRAVITY_CONVERSATION_ID (Antigravity), GEMINI_SESSION_ID (Gemini CLI), CODEX_THREAD_ID (Codex), or
 * LONGRUN_SESSION=<provider>:<id>. When the shell has none, `attach` prints a one-time line
 *     smart-long-run attach: <slug> <token>
 * and stores only the token's hash. That line lands in the transcript of the session that ran
 * the command, and the stop hook / usage.mjs bind the session whose transcript holds the token.
 * A session that did not run `attach` never has the token.
 * Node.js 18+, built-in modules only.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isFile, isMain, isoLocal, parseArgs, readText } from "./lib.mjs";

export const META_FILE = "usage.json";
export const PROVIDER_NAMES = ["claude", "gemini", "antigravity", "codex"];
const ID_RE = /^[A-Za-z0-9_\-]+$/;
const TOKEN_RE = /smart-long-run attach: [a-z0-9\-]+ ([a-f0-9]{24})\b/g;
/** environment name (env.mjs) → transcript provider */
export const ENV_PROVIDER = { "claude-code": "claude", "gemini-cli": "gemini", antigravity: "antigravity", codex: "codex" };

const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");

export function loadMeta(d) {
  try {
    const data = JSON.parse(readText(path.join(d, META_FILE)));
    if (data && typeof data === "object" && !Array.isArray(data)) {
      data.sessions ??= [];
      data.phases ??= [];
      data.claims ??= [];
      return data;
    }
  } catch {
    /* fall through */
  }
  return { sessions: [], phases: [], claims: [] };
}

export function saveMeta(d, meta) {
  try {
    const out = { ...meta };
    if (!out.claims?.length) delete out.claims;
    fs.writeFileSync(path.join(d, META_FILE), JSON.stringify(out, null, 1), "utf8");
  } catch {
    /* usage accounting never breaks the run */
  }
}

/** {provider, id} of the agent session this process runs in, or null when the agent does not export it. */
export function currentSession(env = process.env) {
  const forced = String(env.LONGRUN_SESSION || "");
  const m = forced.match(/^([a-z]+):(.+)$/);
  if (m && PROVIDER_NAMES.includes(m[1]) && ID_RE.test(m[2])) return { provider: m[1], id: m[2] };
  const found = [
    ["claude", env.CLAUDE_CODE_SESSION_ID],
    ["antigravity", env.ANTIGRAVITY_CONVERSATION_ID],
    ["gemini", env.GEMINI_SESSION_ID],
    ["codex", env.CODEX_THREAD_ID],
  ].filter(([, id]) => id && ID_RE.test(id)).map(([provider, id]) => ({ provider, id }));
  if (found.length < 2) return found[0] || null;
  // one agent started from another one's shell: LONGRUN_ENV says which is running the skill
  const want = ENV_PROVIDER[String(env.LONGRUN_ENV || "").trim().toLowerCase()];
  return found.find((s) => s.provider === want) || found[0];
}

export const hasSession = (meta, id) => !!id && (meta.sessions || []).some((s) => s.id === id);

/** Add a session to the run. Returns true when the meta changed. */
export function addSession(meta, { id, provider = "claude", transcript = null }) {
  if (!id || !ID_RE.test(id)) return false;
  const known = meta.sessions.find((s) => s.id === id);
  if (known) {
    if (transcript && known.transcript !== transcript) {
      known.transcript = transcript;
      return true;
    }
    return false;
  }
  const entry = { id, provider, registered: isoLocal() };
  if (transcript) entry.transcript = transcript;
  meta.sessions.push(entry);
  return true;
}

/**
 * Attach the given (or current) session to the run in `d`.
 * → { bound: true, session } or { bound: false, token, line } when the id is unknown here.
 */
export function attach(d, { session = null, env = process.env } = {}) {
  const meta = loadMeta(d);
  session = session || currentSession(env);
  if (session) {
    if (addSession(meta, session)) saveMeta(d, meta);
    return { bound: true, session };
  }
  const token = crypto.randomBytes(12).toString("hex");
  meta.claims.push({ hash: sha(token), at: isoLocal() });
  meta.claims = meta.claims.slice(-8); // an unresolved claim is harmless; keep the list short
  saveMeta(d, meta);
  return { bound: false, token, line: `smart-long-run attach: ${slugOf(d)} ${token}` };
}

function slugOf(d) {
  const s = path.basename(path.resolve(d)).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return s || "run";
}

/**
 * Bind `session` to the run when its transcript holds one of the run's pending attach tokens.
 * Mutates meta; returns true when bound.
 */
export function bindFromTranscript(meta, session) {
  if (!meta.claims?.length || !session?.id || !session.transcript || !isFile(session.transcript)) return false;
  let text;
  try {
    text = readText(session.transcript);
  } catch {
    return false;
  }
  const pending = new Set(meta.claims.map((c) => c.hash));
  for (const m of text.matchAll(TOKEN_RE)) {
    const h = sha(m[1]);
    if (!pending.has(h)) continue;
    meta.claims = meta.claims.filter((c) => c.hash !== h);
    addSession(meta, session);
    return true;
  }
  return false;
}

async function main(argv) {
  const [action, ...rest] = argv;
  let a;
  let pos;
  try {
    ({ opts: a, positionals: pos } = parseArgs(rest, {
      "--session": { name: "session", type: "string" },
      "--json": { name: "json", type: "bool" },
    }));
  } catch (e) {
    console.error(`session.mjs: ${e.message}`);
    return 2;
  }
  if (action === "whoami") {
    const s = currentSession();
    console.log(s ? `${s.provider}:${s.id}` : "unknown (this agent does not export a session id to its shell)");
    return s ? 0 : 1;
  }
  if (action !== "attach" && action !== "show") {
    console.log("usage: node session.mjs attach [dir] [--session <provider>:<id>]\n" +
      "       node session.mjs show [dir] [--json]\n       node session.mjs whoami");
    return 1;
  }
  const { findStateDir } = await import("./statedir.mjs");
  const d = findStateDir(pos[0] || process.cwd());
  if (!d) {
    console.log("no long-run state (.longrun/…/STATE.md) here or above");
    return 1;
  }
  if (action === "show") {
    const meta = loadMeta(d);
    if (a.json) console.log(JSON.stringify({ dir: d, sessions: meta.sessions, pending_claims: meta.claims.length }, null, 2));
    else {
      console.log(`run: ${d}`);
      for (const s of meta.sessions) console.log(`  ${s.provider || "claude"}:${s.id}`);
      if (!meta.sessions.length) console.log("  no session attached — the stop hook holds nobody and usage is wall clock only");
      if (meta.claims.length) console.log(`  ${meta.claims.length} pending attach claim(s)`);
    }
    return 0;
  }
  let session = null;
  if (a.session) {
    const m = a.session.match(/^([a-z]+):(.+)$/);
    if (!m || !PROVIDER_NAMES.includes(m[1]) || !ID_RE.test(m[2])) {
      console.error(`session.mjs: --session must be <${PROVIDER_NAMES.join("|")}>:<id>`);
      return 2;
    }
    session = { provider: m[1], id: m[2] };
  }
  const r = attach(d, { session });
  if (r.bound) console.log(`[session] ${r.session.provider}:${r.session.id} attached to ${d}`);
  else console.log(`${r.line}\n[session] no session id in this shell: the session whose transcript shows the line above owns the run`);
  return 0;
}

// no top-level await: statedir.mjs imports this module back, and a pending await would deadlock that cycle
if (isMain(import.meta.url)) main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
