#!/usr/bin/env node
/**
 * Live dashboard of the runs in a project: contract, criteria, evidence, verification rounds,
 * the diary and what every agent (main session and subagents) is doing — one page, updated as
 * the files change, instead of opening STATE.md, DONE.md, LOG.md, evidence.jsonl … by hand.
 *
 * Usage:
 *   node dashboard.mjs [dir] [--port 4777] [--open]   serve http://127.0.0.1:<port>/
 *   node dashboard.mjs [dir] --snapshot [--run <slug>] print the JSON the page shows, then exit
 *
 * It writes one thing: the user's notes to the agent (inbox.mjs → <state>/inbox.jsonl), through
 * POST /api/inbox and /api/inbox/cancel. Nothing else in the state folder is ever written.
 * It listens on 127.0.0.1 only and answers only requests addressed to localhost; a POST also needs
 * the page's own Origin and the token the server put in the page it served (no other site can write). The page is told to refresh (server-sent events) when a file of
 * the run or a transcript of one of its sessions changes; it polls them every 1.5 s.
 * Run it in the background (`… &`) and stop it when the run is over.
 * Node.js 18+, built-in modules only.
 */
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { collect } from "./activity.mjs";
import { get as cfgGet, projectRoot, resolvePath } from "./config_get.mjs";
import { curated, describe, embed, EVIDENCE_DIR } from "./evidence.mjs";
import * as guard from "./guard.mjs";
import * as inbox from "./inbox.mjs";
import { isFile, isMain, parseArgs, readText, SCRIPTS_DIR } from "./lib.mjs";
import { providerOf } from "./providers/index.mjs";
import { loadMeta } from "./session.mjs";
import { parseDone, parseState, runStatus } from "./state.mjs";
import { waves } from "./waves.mjs";
import { findAllStateDirs } from "./statedir.mjs";
import { summarize } from "./summary.mjs";
import * as usage from "./usage.mjs";
import { readRounds, roundText } from "./verification.mjs";

const PAGE = path.join(SCRIPTS_DIR, "..", "assets", "dashboard.html");
const DOCS = ["REQUEST.md", "SPEC.md", "PLAN.md", "REPORT.md"];
const POLL_MS = 1500;

const safe = (fn, dflt = null) => {
  try {
    return fn();
  } catch {
    return dflt;
  }
};

/** LOG.md → [{at, title, body}] (headed "## YYYY-MM-DD HH:MM — title"; loose lines join the entry above). */
export function parseLog(text) {
  const out = [];
  let cur = null;
  for (const line of String(text || "").split(/\r?\n/)) {
    const m = line.match(/^##\s+(\d{4}-\d{2}-\d{2} \d{2}:\d{2})\s*[—–-]\s*(.*)$/);
    const loose = line.match(/^(\d{4}-\d{2}-\d{2} \d{2}:\d{2})\s*[—–-]\s*(.+)$/);
    if (m || loose) {
      cur = { at: (m || loose)[1], title: (m || loose)[2].trim(), body: "" };
      out.push(cur);
    } else if (cur && !/^#\s/.test(line)) cur.body += line + "\n";
  }
  for (const e of out) e.body = e.body.trim();
  return out;
}

/** Files whose change means the page should refresh: the run's own and its sessions' transcripts. */
function watched(d) {
  const files = [];
  const walk = (dir, depth) => {
    for (const n of safe(() => fs.readdirSync(dir), [])) {
      if (n === "archive") continue;
      const f = path.join(dir, n);
      const st = safe(() => fs.statSync(f));
      if (!st) continue;
      if (st.isDirectory()) {
        if (depth < 1) walk(f, depth + 1);
      } else files.push(f);
    }
  };
  walk(d, 0);
  for (const s of loadMeta(d).sessions || []) {
    for (const t of safe(() => providerOf(s).locate(s), []) || []) files.push(t.file);
  }
  return files;
}

function signature(d) {
  return watched(d).map((f) => {
    const st = safe(() => fs.statSync(f));
    return st ? `${f}:${st.size}:${st.mtimeMs}` : f;
  }).join("|");
}

/** Everything the page shows for one run. */
export function snapshot(d) {
  const u = safe(() => usage.measure(d));
  const s = summarize(d, u);
  const state = parseState(d);
  const sections = state._sections || {};
  delete state._sections;
  const evidence = guard.readEvidence(d);
  const latest = new Map();
  for (const e of evidence) latest.set(e.id, e);
  const rounds = readRounds(d).map((r) => ({ ...r, text: roundText(d, r.round) }));
  const last = rounds.at(-1);
  const w = safe(() => waves(d));
  const waveOf = (id) => {
    if (!w) return null;
    const waiting = w.waiting.find((x) => x.id === id);
    if (waiting) return { state: "waiting", on: waiting.on };
    if (w.ready.some((x) => x.id === id)) return { state: "ready", batch: w.batch.includes(id), alone: w.alone.includes(id) };
    return null;
  };
  const criteria = parseDone(d).map((c) => {
    const e = latest.get(c.id);
    return {
      ...c,
      wave: waveOf(c.id),
      evidence: e ? { exit: e.exit, at: e.at, duration_s: e.duration_s, current: e.hash === c.hash } : null,
      verifier: last?.verdicts?.[c.id] ? { round: last.round, verdict: last.verdicts[c.id], by: last.by, self: /self/i.test(String(last.by || "")) } : null,
      history: rounds.map((r) => r.verdicts?.[c.id] || null),
    };
  });
  const docs = {};
  for (const n of DOCS) {
    const f = path.join(d, n);
    if (isFile(f)) docs[n] = readText(f);
  }
  return {
    generated: new Date().toISOString(),
    id: path.basename(d),
    dir: d,
    language: String(cfgGet("language", projectRoot(d), null) || ""),
    summary: { ...s, usage: undefined },
    state,
    sections,
    criteria,
    waves: w,
    evidence,
    artifacts: safe(() => curated(d).map((a) => describe(d, a)), []),
    rounds,
    log: parseLog(isFile(path.join(d, "LOG.md")) ? readText(path.join(d, "LOG.md")) : ""),
    docs,
    activity: safe(() => collect(d, { limit: 200 }), { agents: [] }),
    inbox: { notes: safe(() => inbox.notes(d), []), accepts: inbox.ACCEPTS.has(runStatus(state)), live: runStatus(state) === "IN_PROGRESS" },
    usage: u && { ...u, scans: undefined },
  };
}

/** When a run began, to the second when the usage record has it (STATE.md only has minutes). */
function startedAt(d, st) {
  const meta = loadMeta(d);
  return String(meta.phases?.[0]?.at || meta.sessions?.[0]?.registered || st.started || "").slice(0, 19).replace("T", " ");
}

/** The project's runs, newest first. */
export function runsOf(start) {
  return findAllStateDirs(start).map((d) => {
    const st = parseState(d);
    return { id: path.basename(d), dir: d, run: st.run || path.basename(d), status: st.status || "?", phase: st.phase || "?",
      updated: st.updated || "", started: startedAt(d, st) };
  }).sort((a, b) => b.started.localeCompare(a.started));
}

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
const TYPES = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif",
  ".svg": "image/svg+xml", ".webm": "video/webm", ".mp4": "video/mp4", ".mov": "video/quicktime", ".html": "text/html; charset=utf-8",
  ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".zip": "application/zip", ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8", ".log": "text/plain; charset=utf-8", ".out": "text/plain; charset=utf-8",
  ".csv": "text/plain; charset=utf-8", ".tsv": "text/plain; charset=utf-8", ".sql": "text/plain; charset=utf-8", ".jsonl": "text/plain; charset=utf-8",
  ".yaml": "text/plain; charset=utf-8", ".yml": "text/plain; charset=utf-8", ".xml": "text/plain; charset=utf-8", ".diff": "text/plain; charset=utf-8", ".woff2": "font/woff2", ".ttf": "font/ttf" };

/** A file of the run that the page may show: only under <state>/evidence/ (or REPORT.md itself); else null. */
export function servable(d, rel) {
  const clean = path.normalize(decodeURIComponent(String(rel || ""))).replace(/^([/\\])+/, "");
  if (clean === "REPORT.md") return path.join(d, clean);
  const abs = path.resolve(d, clean);
  const base = path.resolve(d, EVIDENCE_DIR) + path.sep;
  if (!abs.startsWith(base)) return null;
  try {
    const real = fs.realpathSync(abs);
    return real.startsWith(fs.realpathSync(path.resolve(d, EVIDENCE_DIR)) + path.sep) && fs.statSync(real).isFile() ? real : null;
  } catch {
    return null;
  }
}

const MAX_BODY = 16 * 1024;

/** The JSON body of a request (≤ MAX_BODY), or throws. */
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error("body too large"), { code: 413 }));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
      } catch {
        reject(Object.assign(new Error("invalid JSON"), { code: 400 }));
      }
    });
    req.on("error", reject);
  });
}

/** A write is allowed only from the page this server served: same origin, its token, a JSON body. */
export function writeAllowed(req, token) {
  const origin = String(req.headers.origin || "");
  const host = String(req.headers.host || "");
  let o;
  try {
    o = new URL(origin);
  } catch {
    return false;
  }
  return o.protocol === "http:" && o.host === host && LOCAL_HOSTS.has(o.hostname) &&
    /^application\/json\b/i.test(String(req.headers["content-type"] || "")) &&
    typeof req.headers["x-longrun-token"] === "string" && req.headers["x-longrun-token"].length === token.length &&
    crypto.timingSafeEqual(Buffer.from(req.headers["x-longrun-token"]), Buffer.from(token));
}

export function serve(start, { port = 4777, host = "127.0.0.1", onListen = null, token = crypto.randomBytes(24).toString("hex") } = {}) {
  const cache = new Map(); // id → {sig, data}
  const clients = new Set();
  const dirOf = (id) => runsOf(start).find((r) => r.id === id)?.dir || null;
  const snap = (d) => {
    const sig = signature(d);
    const hit = cache.get(d);
    if (hit && hit.sig === sig) return hit.data;
    const data = snapshot(d);
    cache.set(d, { sig, data });
    return data;
  };

  const sigs = new Map();
  const timer = setInterval(() => {
    if (!clients.size) return;
    let runs;
    try {
      runs = runsOf(start);
    } catch {
      return;
    }
    const listSig = runs.map((r) => `${r.id}:${r.status}:${r.phase}`).join(",");
    if (sigs.get("*") !== listSig) {
      sigs.set("*", listSig);
      for (const c of clients) c.write(`event: runs\ndata: ${JSON.stringify(runs)}\n\n`);
    }
    for (const r of runs) {
      const sig = safe(() => signature(r.dir), "");
      if (sigs.get(r.id) === sig) continue;
      const first = !sigs.has(r.id);
      sigs.set(r.id, sig);
      if (!first) for (const c of clients) c.write(`event: change\ndata: ${JSON.stringify({ id: r.id })}\n\n`);
    }
  }, POLL_MS);

  const server = http.createServer((req, res) => {
    const hostName = String(req.headers.host || "").replace(/:\d+$/, "");
    if (!LOCAL_HOSTS.has(hostName)) {
      res.writeHead(403).end("forbidden");
      return;
    }
    const url = new URL(req.url, "http://localhost");
    const json = (code, body) => {
      res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      res.end(JSON.stringify(body));
    };
    try {
      if (req.method === "POST") {
        if (!writeAllowed(req, token)) {
          json(403, { error: "forbidden" });
          return;
        }
        const d = dirOf(url.searchParams.get("id") || "");
        if (!d) {
          json(404, { error: "unknown run" });
          return;
        }
        if (url.pathname !== "/api/inbox" && url.pathname !== "/api/inbox/cancel") {
          json(404, { error: "not found" });
          return;
        }
        readBody(req).then((body) => {
          try {
            if (url.pathname === "/api/inbox") json(200, inbox.add(d, body.text));
            else json(200, { cancelled: inbox.cancel(d, String(body.note || "")) });
            cache.delete(d);
          } catch (e) {
            json(409, { error: String(e?.message || e) });
          }
        }, (e) => json(e.code || 400, { error: String(e?.message || e) }));
        return;
      }
      if (url.pathname === "/") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
        res.end(readText(PAGE).replace("__LONGRUN_TOKEN__", token));
      } else if (url.pathname === "/api/runs") json(200, runsOf(start));
      else if (url.pathname === "/api/run") {
        const d = dirOf(url.searchParams.get("id") || "");
        if (!d) json(404, { error: "unknown run" });
        else json(200, snap(d));
      } else if (url.pathname.startsWith("/files/")) {
        // /files/<run id>/<path inside the state dir> — evidence and REPORT.md only
        const [, , id, ...rest] = url.pathname.split("/");
        const d = dirOf(decodeURIComponent(id || ""));
        const f = d && servable(d, rest.join("/"));
        if (!f) json(404, { error: "not found" });
        else if (url.searchParams.has("download") && path.basename(f) === "REPORT.md") {
          // the downloaded report travels alone: its screenshots go inside it, or no viewer could show them
          res.writeHead(200, { "content-type": TYPES[".md"], "cache-control": "no-store",
            "content-disposition": `attachment; filename="REPORT-${String(decodeURIComponent(id || "")).replace(/[^\w.-]+/g, "-")}.md"` });
          res.end(embed(d, readText(f)));
        } else {
          const ext = path.extname(f).toLowerCase();
          // evidence files never change once kept: let the browser cache them (the page re-renders on every change)
          res.writeHead(200, { "content-type": TYPES[ext] || "application/octet-stream", "cache-control": path.basename(f) === "REPORT.md" ? "no-store" : "private, max-age=86400",
            "x-content-type-options": "nosniff",
            ...(ext === ".html" ? { "content-security-policy": "default-src 'self' 'unsafe-inline' data: blob:" } : {}),
            ...(url.searchParams.has("download") ? { "content-disposition": `attachment; filename="${path.basename(f).replace(/"/g, "")}"` } : {}) });
          fs.createReadStream(f).pipe(res);
        }
      } else if (url.pathname === "/events") {
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
        res.write(": connected\n\n");
        clients.add(res);
        const ping = setInterval(() => res.write(": ping\n\n"), 15000);
        req.on("close", () => {
          clearInterval(ping);
          clients.delete(res);
        });
      } else json(404, { error: "not found" });
    } catch (e) {
      json(500, { error: String(e?.message || e) });
    }
  });
  server.on("close", () => clearInterval(timer));
  server.listen(port, host, () => onListen?.(server.address().port));
  return server;
}

function openBrowser(url) {
  const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  safe(() => spawn(cmd, args, { stdio: "ignore", detached: true }).unref());
}

function main(argv) {
  let a;
  let pos;
  try {
    ({ opts: a, positionals: pos } = parseArgs(argv, {
      "--port": { name: "port", type: "string" },
      "--host": { name: "host", type: "string", default: "127.0.0.1" },
      "--open": { name: "open", type: "bool" },
      "--snapshot": { name: "snapshot", type: "bool" },
      "--run": { name: "run", type: "string" },
    }));
  } catch (e) {
    console.error(`dashboard.mjs: ${e.message}`);
    return 2;
  }
  const start = resolvePath(pos[0] || process.cwd());
  const runs = runsOf(start);
  if (!runs.length) {
    console.log(`no long-run runs found in ${start} or above`);
    return 1;
  }
  if (a.snapshot) {
    const r = a.run ? runs.find((x) => x.id === a.run) : runs.find((x) => x.dir === start) || runs[0];
    if (!r) {
      console.error(`dashboard.mjs: no run '${a.run}'`);
      return 1;
    }
    console.log(JSON.stringify(snapshot(r.dir), null, 2));
    return 0;
  }
  if (!LOCAL_HOSTS.has(a.host)) {
    console.error("dashboard.mjs: it only listens on 127.0.0.1 / localhost");
    return 2;
  }
  let port = parseInt(a.port || "4777", 10) || 4777;
  const tryListen = (attempt) => {
    const server = serve(start, {
      port, host: a.host,
      onListen: (p) => {
        const url = `http://${a.host === "localhost" ? "localhost" : "127.0.0.1"}:${p}/`;
        console.log(`[dashboard] ${runs.length} run(s) · ${url}  (writes only notes to the agent; Ctrl+C to stop)`);
        if (a.open) openBrowser(url);
      },
    });
    server.on("error", (e) => {
      if (e.code === "EADDRINUSE" && !a.port && attempt < 20) {
        port++;
        tryListen(attempt + 1);
      } else {
        console.error(`dashboard.mjs: ${e.message}`);
        process.exitCode = 1;
      }
    });
  };
  tryListen(0);
  return undefined;
}

if (isMain(import.meta.url)) {
  const code = main(process.argv.slice(2));
  if (code !== undefined) process.exitCode = code;
}
