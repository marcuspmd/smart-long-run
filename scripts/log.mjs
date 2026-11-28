#!/usr/bin/env node
/**
 * Append an entry to LOG.md stamped with the real clock — never write a LOG heading by hand.
 *
 * Usage:
 *   node log.mjs [dir] "<title>" ["<body line>" …]
 *   echo "body" | node log.mjs [dir] "<title>" --stdin
 *
 * Hand-written headings drift: in the web-admin run they said 10:45 when the clock said 09:37,
 * which broke the diary's order and the dashboard's timeline. The scripts already stamp their own
 * entries; this is the same stamp for the agent's notes (decisions, environment, rework hypotheses).
 * Node.js 18+, built-in modules only.
 */
import fs from "node:fs";
import path from "node:path";
import { fmtLocal, isDir, isFile, isMain, parseArgs } from "./lib.mjs";
import { findStateDir } from "./statedir.mjs";

/** Append "## <now> — <title>" and the body to <dir>/LOG.md. Returns the heading written. */
export function appendEntry(d, title, body = "") {
  const f = path.join(d, "LOG.md");
  if (!isFile(f)) fs.writeFileSync(f, "# Log\n", "utf8");
  const head = `## ${fmtLocal()} — ${String(title).replace(/\s+/g, " ").trim()}`;
  fs.appendFileSync(f, `\n${head}\n${body ? String(body).replace(/\s+$/, "") + "\n" : ""}`, "utf8");
  return head;
}

function main(argv) {
  let a;
  let pos;
  try {
    ({ opts: a, positionals: pos } = parseArgs(argv, { "--stdin": { name: "stdin", type: "bool" } }));
  } catch (e) {
    console.error(`log.mjs: ${e.message}`);
    return 2;
  }
  // the first positional is the state dir when it is an existing folder; otherwise the run is found from here
  let d = null;
  if (pos.length > 1 && isDir(path.resolve(pos[0]))) d = findStateDir(pos[0]);
  if (d) pos = pos.slice(1);
  else d = findStateDir(process.cwd());
  if (!d) {
    console.log("no long-run state (.longrun/…/STATE.md) here or above");
    return 1;
  }
  const [title, ...lines] = pos;
  if (!title || !title.trim()) {
    console.error('usage: node log.mjs [dir] "<title>" ["<body line>" …] [--stdin]');
    return 2;
  }
  let body = lines.join("\n");
  if (a.stdin) {
    try {
      body = [body, fs.readFileSync(0, "utf8")].filter((x) => x.trim()).join("\n");
    } catch {
      /* no stdin */
    }
  }
  console.log(`[log] ${appendEntry(d, title, body)}`);
  return 0;
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
