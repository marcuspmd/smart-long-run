#!/usr/bin/env node
/**
 * Claude Code status line: records the session's context window (Claude Code hands it to the status line
 * only — context_window.context_window_size) for the dashboard, and prints one short line:
 *   ctx 41% · 410k/1M · long-run web-admin (execution)
 * Installed by install-statusline.sh. Never fails: a bad payload prints an empty line.
 * Node.js 18+, built-in modules only.
 */
import fs from "node:fs";
import path from "node:path";
import { recordLive } from "./context-window.mjs";
import { isMain } from "./lib.mjs";
import { parseState } from "./state.mjs";

const k = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1).replace(/\.0$/, "")}M` : `${Math.round(n / 1000)}k`);

/** The newest unfinished run under <dir>/.longrun: "long-run <slug> (<phase>)" or "". */
function runLabel(dir) {
  const base = path.join(dir, ".longrun");
  let best = null;
  for (const d of [base, ...(() => {
    try {
      return fs.readdirSync(base).map((n) => path.join(base, n));
    } catch {
      return [];
    }
  })()]) {
    try {
      const st = fs.statSync(path.join(d, "STATE.md"));
      const s = parseState(d);
      if (String(s.status || "").toUpperCase() === "IN_PROGRESS" && (!best || st.mtimeMs > best.t)) best = { t: st.mtimeMs, d, s };
    } catch {
      /* no run here */
    }
  }
  return best ? `long-run ${path.basename(best.d) === ".longrun" ? best.s.run || "" : path.basename(best.d)} (${best.s.phase || "?"})` : "";
}

export function line(p) {
  const c = p?.context_window || {};
  const w = parseInt(c.context_window_size || 0, 10) || 0;
  const u = c.current_usage;
  const used = u ? (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) : 0;
  const pct = c.used_percentage ?? (w && used ? Math.round((used / w) * 100) : null);
  const parts = [];
  if (pct != null && w) parts.push(`ctx ${Math.round(pct)}% · ${k(used)}/${k(w)}`);
  else if (w) parts.push(`ctx window ${k(w)}`);
  const run = runLabel(p?.workspace?.project_dir || p?.cwd || process.cwd());
  if (run) parts.push(run);
  return parts.join(" · ");
}

function main() {
  let p = {};
  try {
    p = JSON.parse(fs.readFileSync(0, "utf8")) || {};
  } catch {
    p = {};
  }
  try {
    recordLive(p);
  } catch {
    /* the line still prints */
  }
  let out = "";
  try {
    out = line(p);
  } catch {
    out = "";
  }
  console.log(out);
  return 0;
}

if (isMain(import.meta.url)) process.exitCode = main();
