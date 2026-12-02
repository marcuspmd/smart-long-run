#!/usr/bin/env node
/**
 * Visual evidence of a run — screenshots, videos, e2e reports — kept next to the state files so the
 * dashboard and the report can show what was really seen, not only that a command exited 0.
 *
 * Usage:
 *   node evidence.mjs attach [dir] D17 shot.png [more…] [--caption "login as Pilot, 375px"]
 *        copy files (a browser screenshot, a recording, a report folder) under <state>/evidence/D17/
 *   node evidence.mjs list [dir] [--json]
 *   node evidence.mjs markdown [dir]      the "Evidence" summary + the screenshots appendix for REPORT.md
 *   node evidence.mjs refresh [dir]       rewrite both in an existing REPORT.md (keeps everything else)
 *   node evidence.mjs standalone [dir] [out.md]  REPORT.md with the images embedded (opens anywhere)
 *
 * What the report and the dashboard show is curated(): per criterion only the latest e2e run (older runs
 * of the same criterion are superseded) plus every manual attach, and one copy per identical file
 * (Playwright writes each screenshot twice: as an attachment and in test-results/).
 *
 * verify.mjs calls collect() after each command criterion: the images, videos, traces and HTML reports the
 * command wrote (mtime after it started) under the usual e2e output folders — test-results/,
 * playwright-report/, cypress/screenshots|videos/, screenshots/, e2e/…/screenshots — anywhere in the
 * project up to 4 levels deep (node_modules, .git and the state dir skipped), plus config evidence.dirs.
 * Config: evidence.collect (default true), evidence.dirs (extra folder names), evidence.max_files (20 per run).
 *
 * Index: <state>/evidence/index.jsonl — {id, file (relative to the state dir), kind, caption, source, at, size}.
 * kind: image | video | report (an HTML report folder: file = its index.html) | trace | file.
 * A `file` is described for people by describe(): its type, size and, for text, line count and first lines —
 * the dashboard shows them on its card (and the whole file in a viewer), REPORT.md in "Appendix — files".
 * Node.js 18+, built-in modules only.
 */
import crypto from "node:crypto";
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
// 80 chars at most, the extension kept (Playwright attachment names run past 80 with their 40-char hash)
const safeName = (s) => {
  const clean = String(s).replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "file";
  const ext = (clean.match(/\.[A-Za-z0-9]{1,8}$/) || [""])[0];
  return clean.length <= 80 ? clean : clean.slice(0, 80 - ext.length).replace(/[-.]+$/, "") + ext;
};
const MAGIC = [["image/png", "89504e47"], ["image/jpeg", "ffd8ff"], ["image/gif", "47494638"], ["image/webp", "52494646"]];
/** The image type of a file from its first bytes (records written before names kept their extension). */
function sniff(f) {
  try {
    const fd = fs.openSync(f, "r");
    const b = Buffer.alloc(4);
    fs.readSync(fd, b, 0, 4, 0);
    fs.closeSync(fd);
    return (MAGIC.find(([, m]) => b.toString("hex").startsWith(m)) || [null])[0];
  } catch {
    return null;
  }
}

/** Every recorded piece of evidence, oldest first. */
export function readArtifacts(d) {
  const f = path.join(d, EVIDENCE_DIR, INDEX);
  if (!isFile(f)) return [];
  const out = [];
  for (const l of readText(f).split("\n")) {
    if (!l.trim()) continue;
    try {
      const r = JSON.parse(l);
      if (!isFile(path.join(d, r.file))) continue;
      if (r.kind === "file" && sniff(path.join(d, r.file))) r.kind = "image";
      out.push(r);
    } catch {
      /* skip */
    }
  }
  return out;
}

const hashOf = (f) => {
  try {
    return crypto.createHash("sha1").update(fs.readFileSync(f)).digest("hex");
  } catch {
    return f;
  }
};
const stampOf = (r) => String(r.file).split("/")[2] || "";

/**
 * What a person should look at: per criterion the e2e evidence of its latest run only (older runs were
 * superseded by it) plus everything attached by hand, one copy per identical file. Oldest first.
 */
export function curated(d, arts = readArtifacts(d)) {
  const latest = new Map();
  for (const r of arts) if (r.source === "e2e" && stampOf(r) > (latest.get(r.id) || "")) latest.set(r.id, stampOf(r));
  const seen = new Map(); // hash → index in out
  const out = [];
  for (const r of arts) {
    if (r.source === "e2e" && stampOf(r) !== latest.get(r.id)) continue;
    if (r.kind !== "image" && r.kind !== "video") {
      out.push(r);
      continue;
    }
    const h = `${r.id}:${r.kind}:${hashOf(path.join(d, r.file))}`;
    const at = seen.get(h);
    if (at === undefined) {
      seen.set(h, out.length);
      out.push(r);
    } else if (path.basename(r.file).length < path.basename(out[at].file).length) out[at] = r; // keep the plainer name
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
  const hashes = new Set();
  const unique = picked.filter(({ f }) => {
    const h = `${kindOf(f)}:${hashOf(f)}`;
    return hashes.has(h) ? false : hashes.add(h);
  });
  for (const { f } of unique.slice(0, max)) {
    const rel = path.relative(root, f);
    const rec = attach(d, id, f, { caption: captionOf(rel), source: "e2e", stamp });
    if (rec) out.push(rec);
  }
  return out;
}

/** A readable caption from an e2e output path: the test folder, without the tool's noise. */
export function captionOf(rel) {
  const parts = String(rel).split(/[\\/]/);
  const file = parts.pop().replace(/-[0-9a-f]{40}(?=\.\w+$)/, "");
  const dir = parts.filter((x) => !OUT_DIRS.has(x) && !/^(attachments|data|apps?|web|e2e)$/i.test(x)).pop() || "";
  const test = dir.replace(/^[\w.-]*?\.(?=[^.]+$)/, "").replace(/-[0-9a-f]{5}-/, " ").replace(/-+/g, " ").replace(/\s+/g, " ").trim();
  return test && !file.toLowerCase().includes(test.toLowerCase()) ? `${test} — ${file}` : file;
}

const timeOf = (a) => Date.parse(a.at) || 0;
/** Timeline order: the most recent evidence first, so what is current is never mixed with what is old. */
export const newestFirst = (arts) => [...arts].sort((a, b) => timeOf(b) - timeOf(a));
/** "2026-12-02 09:08" (the local time the record was kept) */
const when = (a) => String(a.at || "").slice(0, 16).replace("T", " ");
/** Per criterion, newest first inside each, and the criterion with the newest evidence first. */
const byCriterion = (arts) => {
  const by = new Map();
  for (const a of newestFirst(arts)) (by.get(a.id) || by.set(a.id, []).get(a.id)).push(a);
  return [...by];
};
const capText = (a) => {
  let c = String(a.caption || path.basename(a.file));
  // records from before captionOf(): "test-results / phase-00.web-…-tablet" → "… tablet — usuarios.png"
  if (a.source === "e2e" && / \/ /.test(c)) c = captionOf([...c.split(" / "), path.basename(a.file)].join("/"));
  return c.replace(/[[\]\n]/g, " ").trim();
};
export const APPENDIX = "## Appendix — screenshots";
export const FILE_APPENDIX = "## Appendix — files";

// What a non-image artifact is, at a glance: its type in words, its size, and (for text) its first lines.
// In the gia run the dashboard showed four 📎 cards whose one-line captions were cut off: nobody could tell
// the oracle checks from the SQL check without downloading each file.
const TYPE_NAMES = { txt: "text", log: "log", out: "output", md: "markdown", json: "JSON", jsonl: "JSON lines", csv: "CSV table",
  tsv: "TSV table", sql: "SQL", xml: "XML", yaml: "YAML", yml: "YAML", html: "HTML report", zip: "archive", diff: "diff",
  patch: "diff", pdf: "PDF", xlsx: "spreadsheet", har: "HAR (network)" };
const TEXT_EXT = /\.(txt|log|out|md|json|jsonl|csv|tsv|sql|xml|ya?ml|diff|patch|ini|toml|har|sh|py|js|ts)$/i;
const TEXT_MAX = 2 * 1024 * 1024;

function isText(f, size) {
  if (TEXT_EXT.test(f)) return size <= TEXT_MAX;
  if (size > TEXT_MAX || IMG.test(f) || VID.test(f) || /\.(zip|pdf|xlsx?|docx?|gz|tar)$/i.test(f)) return false;
  try {
    const fd = fs.openSync(f, "r");
    const b = Buffer.alloc(Math.min(4096, size));
    fs.readSync(fd, b, 0, b.length, 0);
    fs.closeSync(fd);
    return !b.includes(0);
  } catch {
    return false;
  }
}

export const fmtSize = (n) => (n == null ? "" : n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/**
 * The record plus what a person needs to tell it apart: name, ext ("TXT"), type ("text", "SQL", "HTML report"),
 * size, and for text files the line count and the first `previewLines` lines (each cut at 160 chars).
 */
export function describe(d, a, { previewLines = 14 } = {}) {
  const f = path.join(d, a.file);
  const name = a.kind === "report" ? path.basename(path.dirname(a.file)) : path.basename(a.file);
  const ext = (path.extname(a.file).slice(1) || "").toLowerCase();
  let size = a.size;
  try {
    if (size == null) size = fs.statSync(f).size;
  } catch {
    /* gone */
  }
  const type = a.kind === "image" ? "screenshot" : a.kind === "video" ? "video" : a.kind === "trace" ? "trace" : a.kind === "report" ? "HTML report" : TYPE_NAMES[ext] || (ext ? ext.toUpperCase() : "file");
  const out = { ...a, name, ext: ext.toUpperCase(), type, size };
  if (a.kind === "file" && size != null && isText(f, size)) {
    try {
      const text = readText(f).replace(/\r\n/g, "\n");
      const lines = text.replace(/\n$/, "").split("\n");
      out.text = true;
      out.lines = lines.length;
      out.preview = lines.slice(0, previewLines).map((l) => (l.length > 160 ? l.slice(0, 159) + "…" : l)).join("\n");
    } catch {
      /* unreadable: no preview */
    }
  }
  return out;
}

/** "TXT · 10.5 KB · 214 lines", or "CSV table · CSV · …" when the type says more than the extension */
export const facts = (x) => {
  const t = String(x.type || "");
  const typeSays = t && !["text", "file"].includes(t) && t.toUpperCase() !== String(x.ext || "").toUpperCase();
  return [typeSays ? t : "", x.ext || t, fmtSize(x.size), x.lines ? `${x.lines} line${x.lines === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ");
};

/**
 * The "Evidence" section of REPORT.md: per criterion what was kept (counts, videos, reports as links) —
 * the screenshots themselves go big, one after the other, in appendix(), at the end of the report.
 */
export function markdown(d, arts = curated(d)) {
  if (!arts.length) return "## Evidence\n\n- no screenshot, recording or e2e report was recorded (`evidence.mjs attach`)\n";
  const lines = ["## Evidence", ""];
  for (const [id, list] of byCriterion(arts)) {
    const imgs = list.filter((a) => a.kind === "image").length;
    lines.push(`- **${id}** (latest ${when(list[0])})${imgs ? ` — ${imgs} screenshot(s), see [${APPENDIX.slice(3)}](#appendix--screenshots)` : ""}`);
    for (const a of list.filter((x) => x.kind !== "image")) {
      const x = describe(d, a, { previewLines: 0 });
      const cap = capText(a);
      const name = cap.includes(x.name) ? "" : ` \`${x.name}\``;
      lines.push(`  - ${when(a)} ${{ video: "🎬", report: "📊", trace: "🧭" }[a.kind] || "📄"} [${cap}](${a.file})${name} — ${facts(x)}` +
        (x.text ? `; first lines in [${FILE_APPENDIX.slice(3)}](#appendix--files)` : ""));
    }
  }
  return lines.join("\n") + "\n";
}

/** The last section of REPORT.md: every kept screenshot at full size, one per block, dated, newest first. */
export function appendix(d, arts = curated(d)) {
  const imgs = arts.filter((a) => a.kind === "image");
  if (!imgs.length) return "";
  const lines = [APPENDIX, ""];
  for (const a of newestFirst(imgs)) lines.push(`### ${when(a)} · ${a.id} — ${capText(a)}`, "", `![${a.id} — ${capText(a)}](${a.file})`, "");
  return lines.join("\n");
}

/**
 * After the screenshots: the first lines of every text file kept as evidence (test output, oracle checks, SQL),
 * so the report — and its PDF — says what each file holds without opening it.
 */
export function fileAppendix(d, arts = curated(d), { maxLines = 40 } = {}) {
  const files = arts.filter((a) => a.kind === "file").map((a) => describe(d, a, { previewLines: maxLines })).filter((x) => x.text);
  if (!files.length) return "";
  const lines = [FILE_APPENDIX, ""];
  for (const x of newestFirst(files)) {
    const fence = x.preview.includes("```") ? "~~~~" : "```";
    lines.push(`### ${when(x)} · ${x.id} — ${capText(x)}`, "", `[\`${x.name}\`](${x.file}) · ${facts(x)}`, "", `${fence}text`, x.preview, fence);
    if (x.lines > maxLines) lines.push("", `… ${x.lines - maxLines} more line(s) in the file.`);
    lines.push("");
  }
  return lines.join("\n");
}

/** Replace the Evidence section and the appendices of an existing REPORT.md text; the rest is kept as is. */
export function refreshText(d, text) {
  const ev = markdown(d).trim();
  const ap = [appendix(d).trim(), fileAppendix(d).trim()].filter(Boolean).join("\n\n");
  let t = String(text).replace(/\n## Appendix — (screenshots|files)\n[\s\S]*?(?=\n## (?!#)|$)/g, "\n");
  if (/\n## Evidence\n/.test(t)) t = t.replace(/\n## Evidence\n[\s\S]*?(?=\n## (?!#))/, `\n${ev}\n`);
  else t = t.replace(/\n## (Deviations|Integrity|Usage)/, `\n${ev}\n\n## $1`);
  return t.trimEnd() + (ap ? `\n\n${ap}` : "") + "\n";
}

const MIME = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".svg": "image/svg+xml" };
/** The markdown with every evidence/… image embedded as a data URI — one file that shows its images anywhere. */
export function embed(d, text) {
  return String(text).replace(/!\[([^\]]*)\]\((evidence\/[^)\s]+)\)/g, (m, alt, rel) => {
    const f = path.resolve(d, rel);
    const type = MIME[path.extname(f).toLowerCase()] || sniff(f);
    if (!type || !f.startsWith(path.resolve(d, EVIDENCE_DIR) + path.sep) || !isFile(f)) return m;
    return `![${alt}](data:${type};base64,${fs.readFileSync(f).toString("base64")})`;
  });
}

function main(argv) {
  const [action, ...rest] = argv;
  let a;
  let pos;
  try {
    ({ opts: a, positionals: pos } = parseArgs(rest, {
      "--caption": { name: "caption", type: "string", default: "" },
      "--json": { name: "json", type: "bool" },
      "--all": { name: "all", type: "bool" },
    }));
  } catch (e) {
    console.error(`evidence.mjs: ${e.message}`);
    return 2;
  }
  if (!["attach", "list", "markdown", "refresh", "standalone"].includes(action)) {
    console.log("usage: node evidence.mjs attach [dir] D17 file… [--caption text] | list [dir] [--json] [--all] | markdown [dir] | refresh [dir] | standalone [dir] [out.md]");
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
    console.log(markdown(d) + "\n" + appendix(d));
    return 0;
  }
  const rep = path.join(d, "REPORT.md");
  if (action === "refresh" || action === "standalone") {
    if (!isFile(rep)) {
      console.error("evidence.mjs: no REPORT.md yet (report.mjs writes it)");
      return 1;
    }
    if (action === "refresh") {
      fs.writeFileSync(rep, refreshText(d, readText(rep)), "utf8");
      console.log(`[evidence] REPORT.md: Evidence section and screenshots appendix rewritten (${curated(d).length} item(s))`);
      return 0;
    }
    const out = path.resolve(pos[1] || path.join(d, "REPORT.standalone.md"));
    fs.writeFileSync(out, embed(d, readText(rep)), "utf8");
    console.log(`[evidence] ${out} — REPORT.md with its images embedded (${Math.round(fs.statSync(out).size / 1024)} KB)`);
    return 0;
  }
  const arts = a.all ? readArtifacts(d) : curated(d);
  if (a.json) console.log(JSON.stringify(arts, null, 2));
  else if (!arts.length) console.log("no evidence attached yet");
  else for (const r of arts) console.log(`${r.id.padEnd(5)} ${r.kind.padEnd(6)} ${r.source.padEnd(6)} ${r.file}${r.caption ? `  — ${r.caption}` : ""}`);
  return 0;
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
