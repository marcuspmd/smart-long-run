#!/usr/bin/env node
/**
 * Markdown section editor behind manage-memory.sh (add / remove / replace / compact / stats).
 *
 * Usage: node memory.mjs <file> <add|remove|replace|compact|stats> <section> <entry> <find> <replace_with>
 * Call it through `bash manage-memory.sh`, which resolves the file and the arguments.
 */
import fs from "node:fs";
import path from "node:path";
import { SCRIPTS_DIR, isFile, isMain, readText } from "./lib.mjs";

const DEFAULT_ORDER = ["Project Commands", "Conventions & Constraints", "Standing Decisions", "Known Pitfalls", "Run History"];

function readMemory(file) {
  const header = [];
  const sections = new Map();
  let current = null;
  for (const line of readText(file).split(/\r?\n/)) {
    const s = line.trim();
    if (s.startsWith("## ")) {
      current = s.slice(3).trim();
      if (!sections.has(current)) sections.set(current, []);
    } else if (current !== null) {
      if (s) sections.get(current).push(s);
    } else {
      header.push(line);
    }
  }
  return { header, sections };
}

function writeMemory(file, header, sections) {
  const out = [];
  const top = header.join("\n").trim();
  out.push(top || "# Long Run Memory", "");
  const emit = (sec, items) => {
    out.push(`## ${sec}`, "");
    out.push(...items);
    if (items.length) out.push("");
  };
  for (const sec of DEFAULT_ORDER) emit(sec, sections.get(sec) || []);
  for (const [sec, items] of sections) if (!DEFAULT_ORDER.includes(sec)) emit(sec, items);
  fs.writeFileSync(file, out.join("\n").trim() + "\n", "utf8");
}

const normalize = (t) => (t.trim().startsWith("- ") ? t.trim() : `- ${t.trim()}`);

/** The illustrative entries of references/memory-guide.md: examples, never this project's knowledge. */
function guideExamples() {
  const f = path.join(SCRIPTS_DIR, "..", "references", "memory-guide.md");
  if (!isFile(f)) return new Set();
  const block = readText(f).match(/```markdown\n([\s\S]*?)```/);
  return new Set((block ? block[1] : "").split("\n").map((l) => l.trim()).filter((l) => l.startsWith("- ")));
}

// a Run History line: "- 2026-11-28 · <slug> · <STATUS> · …"
const RUN_LINE = /^- \d{4}-\d{2}-\d{2} · \S+ · [A-Z_]+\b/;

/** Why this entry must not be added, or null. */
export function rejectEntry(section, formatted) {
  // datasul-consult: the guide's "TypeScript 7 rejects …" example landed in a Python project's memory
  if (guideExamples().has(formatted)) return "this line is an example from references/memory-guide.md, not something this project learned";
  if (section === "Run History" && !RUN_LINE.test(formatted)) {
    return "Run History takes one line per run (`- <date> · <slug> · <status> · <passed>/<total> · <usage>`); put a learning in Known Pitfalls, Conventions & Constraints or Standing Decisions";
  }
  return null;
}

export function run(file, action, targetSec, entry, findText, replaceWith) {
  [targetSec, entry, findText, replaceWith] = [targetSec, entry, findText, replaceWith].map((x) => (x || "").trim());
  const { header, sections } = readMemory(file);
  const inScope = (sec) => !targetSec || sec.toLowerCase() === targetSec.toLowerCase();

  if (action === "add") {
    if (!entry) {
      console.error("[manage-memory] Error: --entry required for add action");
      return 1;
    }
    const want = (targetSec || "Known Pitfalls").toLowerCase();
    const matched = [...sections.keys()].find((k) => k.toLowerCase() === want)
      || DEFAULT_ORDER.find((k) => k.toLowerCase() === want) || targetSec || "Known Pitfalls";
    if (!sections.has(matched)) sections.set(matched, []);
    const formatted = normalize(entry);
    const why = rejectEntry(matched, formatted);
    if (why) {
      console.error(`[manage-memory] not added to [${matched}]: ${why}`);
      return 2;
    }
    if (sections.get(matched).includes(formatted)) {
      console.log(`[manage-memory] Entry already exists in [${matched}], skipping.`);
    } else {
      sections.get(matched).push(formatted);
      writeMemory(file, header, sections);
      console.log(`[manage-memory] Added to [${matched}]: ${formatted}`);
    }
    return 0;
  }

  if (action === "remove" || action === "replace") {
    if (!findText || (action === "replace" && !replaceWith)) {
      console.error(action === "remove" ? "[manage-memory] Error: find text required for remove action"
        : "[manage-memory] Error: find text and --with replacement required");
      return 1;
    }
    const needle = findText.toLowerCase();
    const replacement = action === "replace" ? normalize(replaceWith) : null;
    let n = 0;
    for (const [sec, items] of sections) {
      if (!inScope(sec)) continue;
      const kept = [];
      for (const it of items) {
        if (!it.toLowerCase().includes(needle)) {
          kept.push(it);
          continue;
        }
        n++;
        if (replacement) {
          kept.push(replacement);
          console.log(`[manage-memory] Replaced in [${sec}]:\n  Old: ${it}\n  New: ${replacement}`);
        } else {
          console.log(`[manage-memory] Removed from [${sec}]: ${it}`);
        }
      }
      sections.set(sec, kept);
    }
    if (n) {
      writeMemory(file, header, sections);
      console.log(`[manage-memory] Total ${action === "remove" ? "removed" : "replaced"}: ${n}`);
    } else {
      console.log(`[manage-memory] No entry matching '${findText}' found.`);
    }
    return 0;
  }

  if (action === "compact") {
    let before = 0;
    let after = 0;
    for (const [sec, items] of sections) {
      before += items.length;
      const deduped = [...new Set(items.map((x) => x.trim()).filter(Boolean))];
      after += deduped.length;
      sections.set(sec, deduped);
    }
    writeMemory(file, header, sections);
    console.log(`[manage-memory] Memory compacted: ${before} -> ${after} entries (pruned ${before - after} duplicates).`);
    return 0;
  }

  if (action === "stats") {
    console.log(`Long Run Memory: ${file}`);
    let total = 0;
    for (const sec of DEFAULT_ORDER) {
      const cnt = (sections.get(sec) || []).length;
      total += cnt;
      console.log(`  ${sec}: ${cnt} entries`);
    }
    for (const [sec, items] of sections) {
      if (DEFAULT_ORDER.includes(sec)) continue;
      total += items.length;
      console.log(`  ${sec} (custom): ${items.length} entries`);
    }
    console.log(`Total rules/entries: ${total}`);
    return 0;
  }

  console.error(`[manage-memory] unknown action: ${action}`);
  return 1;
}

if (isMain(import.meta.url)) process.exitCode = run(...process.argv.slice(2));
