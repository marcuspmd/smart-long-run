#!/usr/bin/env node
/**
 * Open the live dashboard of this project's runs in the browser, without asking the agent.
 *
 * Reuses a dashboard that is already serving this project (ports 4777–4796) and only opens the browser on it;
 * otherwise starts `dashboard.mjs <root> --open` detached, so it outlives the caller (the prompt hook, a shell).
 * The prompt hook runs it for `/smart-long-run dashboard` (and `/long-run-dashboard`) and blocks the prompt:
 * no model call, nothing added to the conversation, the run in progress is not interrupted.
 *
 * Usage:  node open-dashboard.mjs [dir] [--no-browser]    prints the URL
 * Node.js 18+, built-in modules only.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { resolvePath } from "./config_get.mjs";
import { isMain, SCRIPTS_DIR } from "./lib.mjs";

export const FIRST_PORT = 4777;
const PORTS = 20; // dashboard.mjs tries 4777 and the next 19 when a port is taken

/** GET http://127.0.0.1:<port>/api/runs → parsed JSON, or null (closed port, another server, timeout). */
function runsAt(port, timeoutMs = 400) {
  return new Promise((resolve) => {
    const req = http.get({ host: "127.0.0.1", port, path: "/api/runs", timeout: timeoutMs }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (c) => (body += c));
      res.on("end", () => {
        try {
          const j = JSON.parse(body);
          resolve(Array.isArray(j) ? j : null);
        } catch {
          resolve(null);
        }
      });
    });
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve(null));
  });
}

const inside = (dir, root) => {
  const rel = path.relative(root, dir);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
};

/** The port of a dashboard already serving runs of `root`, or null. */
export async function findRunning(root, { first = FIRST_PORT, count = PORTS } = {}) {
  for (let p = first; p < first + count; p++) {
    const runs = await runsAt(p);
    if (runs && runs.some((r) => r && typeof r.dir === "string" && inside(r.dir, root))) return p;
  }
  return null;
}

export function openBrowser(url) {
  const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  try {
    spawn(cmd, args, { stdio: "ignore", detached: true }).unref();
  } catch {
    /* no browser here: the URL is printed */
  }
}

/** Waits up to `ms` for the "[dashboard] … http://…/" line the new server prints. */
function waitForUrl(logFile, ms) {
  const until = Date.now() + ms;
  return new Promise((resolve) => {
    const tick = () => {
      let text = "";
      try {
        text = fs.readFileSync(logFile, "utf8");
      } catch {
        text = "";
      }
      const m = text.match(/http:\/\/[^\s/]+:\d+\//);
      if (m) return resolve(m[0]);
      if (/no long-run runs found|dashboard\.mjs:/.test(text) || Date.now() > until) return resolve(null);
      setTimeout(tick, 100);
    };
    tick();
  });
}

/**
 * Open (or start) the dashboard for `root`. → {url, started, error}
 * `browser: false` only reports the URL (tests).
 */
export async function openDashboard(root, { browser = true, waitMs = 3000 } = {}) {
  root = resolvePath(root);
  const port = await findRunning(root);
  if (port) {
    const url = `http://127.0.0.1:${port}/`;
    if (browser) openBrowser(url);
    return { url, started: false, error: null };
  }
  const log = path.join(os.tmpdir(), `smart-long-run-dashboard-${process.pid}-${Date.now()}.log`);
  const fd = fs.openSync(log, "w");
  const args = [path.join(SCRIPTS_DIR, "dashboard.mjs"), root];
  if (browser) args.push("--open");
  const child = spawn(process.execPath, args, { cwd: root, detached: true, stdio: ["ignore", fd, fd] });
  child.unref();
  fs.closeSync(fd);
  const url = await waitForUrl(log, waitMs);
  if (url) return { url, started: true, error: null };
  let text = "";
  try {
    text = fs.readFileSync(log, "utf8").trim();
  } catch {
    text = "";
  }
  return { url: null, started: true, error: text || `the dashboard did not answer in ${waitMs / 1000}s — log: ${log}` };
}

async function main(argv) {
  const browser = !argv.includes("--no-browser");
  const dir = argv.find((x) => !x.startsWith("--")) || process.cwd();
  const r = await openDashboard(dir, { browser });
  if (r.url) {
    console.log(`[dashboard] ${r.started ? "started" : "already running"} · ${r.url}`);
    return 0;
  }
  console.error(`[dashboard] ${r.error}`);
  return 1;
}

if (isMain(import.meta.url)) main(process.argv.slice(2)).then((c) => (process.exitCode = c));
