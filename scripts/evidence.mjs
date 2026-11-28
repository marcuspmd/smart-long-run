#!/usr/bin/env node
/**
 * Visual evidence of a run — screenshots, videos, e2e reports — kept next to the state files so the
 * dashboard and the report can show what was really seen, not only that a command exited 0.
 *
 * Usage:
 *   node evidence.mjs attach [dir] D17 shot.png [more…] [--caption "login as Pilot, 375px"]
 *        copy files (a browser screenshot, a recording, a report folder) under <state>/evidence/D17/
 *   node evidence.mjs list [dir] [--json]
 *   node evidence.mjs markdown [dir]      the "Evidence" section for REPORT.md (images inline, by criterion)
 *
 * verify.mjs calls collect() after each command criterion: the images, videos, traces and HTML reports the
 * command wrote (mtime after it started) under the usual e2e output folders — test-results/,
 * playwright-report/, cypress/screenshots|videos/, screenshots/, e2e/…/screenshots — anywhere in the
 * project up to 4 levels deep (node_modules, .git and the state dir skipped), plus config evidence.dirs.
 * Config: evidence.collect (default true), evidence.dirs (extra folder names), evidence.max_files (20 per run).
 *
 * Index: <state>/evidence/index.jsonl — {id, file (relative to the state dir), kind, caption, source, at, size}.
 * kind: image | video | report (an HTML report folder: file = its index.html) | trace | file.
 * Node.js 18+, built-in modules only.
 */
import fs from "node:fs";
import path from "node:path";
import { get as cfgGet, projectRoot } from "./config_get.mjs";
import { isFile, isMain, isoLocal, parseArgs, readText } from "./lib.mjs";
import { findStateDir } from "./statedir.mjs";

export const EVIDENCE_DIR = "evidence";
const INDEX = "index.jsonl";
const IMG = /\.(png|jpe?g|webp|gif|svg)$/i;
const VID = /\.(webm|mp4|mov)$/i;
const TRACE = /(^|[-_.])trace\.zip$/i;
const OUT_DIRS = new Set(["test-results", "playwright-report", "screenshots", "videos", "cypress", "e2e-results", "artifacts", "__screenshots__"]);
const SKIP = new Set(["node_modules", ".git", ".longrun", ".next", "dist", "build", "target", ".venv", "venv", "vendor", ".turbo", ".cache"]);
const MAX_BYTES = 15 * 1024 * 1024;

export const kindOf = (f) => (IMG.test(f) ? "image" : VID.test(f) ? "video" : TRACE.test(f) ? "trace" : /index\.html$/i.test(f) ? "report" : "file");
const safeName = (s) => String(s).replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "file";

/** Every recorded piece of evidence, oldest first. */
export function readArtifacts(d) {
  const f = path.join(d, EVIDENCE_DIR, INDEX);
  if (!isFile(f)) return [];
  const out = [];
  for (const l of readText(f).split("\n")) {
    if (!l.trim()) continue;
    try {
      const r = JSON.parse(l);
      if (isFile(path.join(d, r.file))) out.push(r);
    } catch {
      /* skip */
    }
  }
  return out;
}

function record(d, rec) {
  fs.mkdirSync(path.join(d, EVIDENCE_DIR), { recursive: true });
  fs.appendFileSync(path.join(d, EVIDENCE_DIR, INDEX), JSON.stringify(rec) + "\n", "utf8");
  return rec;
}

function dirSize(p) {
  let n = 0;
  for (const e of fs.readdirSync(p, { withFileTypes: true })) {
    const f = path.join(p, e.name);
    n += e.isDirectory() ? dirSize(f) : fs.statSync(f).size;
    if (n > 60 * 1024 * 1024) return n;
  }
  return n;
}

/** Copy one file or report folder in; returns the record or null (missing, too big). */
export function attach(d, id, src, { caption = "", source = "manual", stamp = null } = {}) {
  const abs = path.resolve(src);
  if (!fs.existsSync(abs)) return null;
  const crit = String(id || "run").toUpperCase();
  const sub = path.join(EVIDENCE_DIR, crit, stamp || isoLocal().slice(0, 19).replace(/[:T]/g, "-"));
  fs.mkdirSync(path.join(d, sub), { recursive: true });
  const st = fs.statSync(abs);
  if (st.isDirectory()) { // an HTML report: copied whole when it has an index.html and is not huge
    if (!isFile(path.join(abs, "index.html")) || dirSize(abs) > 60 * 1024 * 1024) return null;
    const name = safeName(path.basename(abs));
    fs.cpSync(abs, path.join(d, sub, name), { recursive: true });
    const file = path.join(sub, name, "index.html").split(path.sep).join("/");
    return record(d, { id: crit, file, kind: "report", caption, source, at: isoLocal(), size: dirSize(path.join(d, sub, name)) });
  }
  if (st.size > MAX_BYTES) return null;
  let name = safeName(path.basename(abs));
  for (let i = 2; fs.existsSync(path.join(d, sub, name)); i++) name = `${i}-${safeName(path.basename(abs))}`;
  fs.copyFileSync(abs, path.join(d, sub, name));
  const file = path.join(sub, name).split(path.sep).join("/");
  return record(d, { id: crit, file, kind: kindOf(name), caption, source, at: isoLocal(), size: st.size });
}

/** Folders where e2e tools write their output, found under the project (depth ≤ 4). */
function outputDirs(root, extra = []) {
  const names = new Set([...OUT_DIRS, ...extra]);
  const found = [];
  const walk = (dir, depth) => {
    let es;
    try {
      es = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of es) {
      if (!e.isDirectory() || SKIP.has(e.name)) continue;
      const p = path.join(dir, e.name);
      if (names.has(e.name)) found.push(p);
      else if (depth < 4 && !e.name.startsWith(".")) walk(p, depth + 1);
    }
  };
  walk(root, 0);
  return found;
}

/**
 * After a command ran (started at `sinceMs`): attach what it produced under the e2e output folders —
 * images, videos, traces, and an HTML report folder as one piece. Returns the records.
 */
export function collect(d, id, sinceMs) {
  const root = projectRoot(d);
  if (String(cfgGet("evidence.collect", root, "true")) === "false") return [];
  const extra = [].concat(cfgGet("evidence.dirs", root, []) || []).map(String);
  const max = parseInt(cfgGet("evidence.max_files", root, 20), 10) || 20;
  const stamp = isoLocal().slice(0, 19).replace(/[:T]/g, "-");
  const picked = [];
  const reports = [];
  for (const dir of outputDirs(root, extra)) {
    const walk = (p, depth) => {
      let es;
      try {
        es = fs.readdirSync(p, { withFileTypes: true });
      } catch {
        return;
      }
      if (es.some((e) => e.name === "index.html")) {
        try {
          if (fs.statSync(path.join(p, "index.html")).mtimeMs >= sinceMs - 1000) reports.push(p);
        } catch {
          /* gone */
        }
        return; // a report folder is attached whole, not file by file
      }
      for (const e of es) {
        const f = path.join(p, e.name);
        if (e.isDirectory()) {
          if (depth < 6) walk(f, depth + 1);
          continue;
        }
        if (!IMG.test(e.name) && !VID.test(e.name) && !TRACE.test(e.name)) continue;
        try {
          const st = fs.statSync(f);
          if (st.mtimeMs >= sinceMs - 1000 && st.size <= MAX_BYTES) picked.push({ f, t: st.mtimeMs });
        } catch {
          /* gone */
        }
      }
    };
    walk(dir, 0);
  }
  const out = [];
  for (const r of [...new Set(reports)].slice(0, 3)) {
    const rec = attach(d, id, r, { caption: path.relative(root, r), source: "e2e", stamp });
    if (rec) out.push(rec);
  }
  // images first (what a person looks at), then videos and traces; newest first
  const rank = (f) => (IMG.test(f) ? 0 : VID.test(f) ? 1 : 2);
  picked.sort((a, b) => rank(a.f) - rank(b.f) || b.t - a.t);
  for (const { f } of picked.slice(0, max)) {
    const rel = path.relative(root, f);
    const rec = attach(d, id, f, { caption: rel.split(path.sep).slice(-3, -1).join(" / ") || rel, source: "e2e", stamp });
    if (rec) out.push(rec);
  }
  return out;
}

/** The "Evidence" section of REPORT.md: per criterion, images inline, the rest as links. */
export function markdown(d) {
  const arts = readArtifacts(d);
  if (!arts.length) return "## Evidence\n\n- no screenshot, recording or e2e report was recorded (`evidence.mjs attach`)\n";
  const by = new Map();
  for (const a of arts) (by.get(a.id) || by.set(a.id, []).get(a.id)).push(a);
  const lines = ["## Evidence", ""];
  for (const [id, list] of [...by].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }))) {
    lines.push(`### ${id}`, "");
    for (const a of list) {
      const cap = a.caption || path.basename(a.file);
      if (a.kind === "image") lines.push(`![${cap}](${a.file})`);
      else lines.push(`- ${{ video: "🎬", report: "📊", trace: "🧭" }[a.kind] || "📎"} [${cap}](${a.file})`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

function main(argv) {
  const [action, ...rest] = argv;
  let a;
  let pos;
  try {
    ({ opts: a, positionals: pos } = parseArgs(rest, {
      "--caption": { name: "caption", type: "string", default: "" },
      "--json": { name: "json", type: "bool" },
    }));
  } catch (e) {
    console.error(`evidence.mjs: ${e.message}`);
    return 2;
  }
  if (!["attach", "list", "markdown"].includes(action)) {
    console.log("usage: node evidence.mjs attach [dir] D17 file… [--caption text] | list [dir] [--json] | markdown [dir]");
    return 1;
  }
  const idAt = pos.findIndex((x) => /^D\d+$/i.test(x));
  const d = findStateDir((idAt > 0 ? pos[0] : action !== "attach" ? pos[0] : null) || process.cwd());
  if (!d) {
    console.log("no long-run state (.longrun/…/STATE.md) here or above");
    return 1;
  }
  if (action === "attach") {
    if (idAt < 0) {
      console.error("evidence.mjs attach: name the criterion (D17) before the files");
      return 2;
    }
    const files = pos.slice(idAt + 1);
    if (!files.length) {
      console.error("evidence.mjs attach: no file given");
      return 2;
    }
    let bad = 0;
    for (const f of files) {
      const r = attach(d, pos[idAt], f, { caption: a.caption });
      if (r) console.log(`[evidence] ${r.id}: ${r.kind} ${r.file}`);
      else {
        bad++;
        console.error(`[evidence] skipped ${f} (missing, over 15 MB, or a folder without index.html)`);
      }
    }
    return bad ? 1 : 0;
  }
  if (action === "markdown") {
    console.log(markdown(d));
    return 0;
  }
  const arts = readArtifacts(d);
  if (a.json) console.log(JSON.stringify(arts, null, 2));
  else if (!arts.length) console.log("no evidence attached yet");
  else for (const r of arts) console.log(`${r.id.padEnd(5)} ${r.kind.padEnd(6)} ${r.source.padEnd(6)} ${r.file}${r.caption ? `  — ${r.caption}` : ""}`);
  return 0;
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
