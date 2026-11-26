#!/usr/bin/env node
/**
 * Read one value from the smart-long-run config, section-aware (no YAML library needed).
 *
 * Usage: node config_get.mjs <section.key | key> [default] [--root DIR]
 *   node config_get.mjs state.dir .longrun
 *   node config_get.mjs limits.max_failures_per_criterion 3
 *   node config_get.mjs language
 *
 * Looks in <root>/.ai/long-run.yml(.yaml), then ~/.ai/long-run.yml(.yaml); the first file
 * that defines the key wins (project over global). Prints the default when not found.
 * Supports the subset of YAML the config uses: nested maps by indentation, scalars,
 * inline maps ({ a: 1, b: 2 }). Lists are returned as a JSON array.
 * Node.js 18+, built-in modules only.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isDir, isFile, isMain } from "./lib.mjs";

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** Remove a trailing YAML comment that is not inside quotes. */
function stripComment(v) {
  let out = "";
  let q = null;
  for (let i = 0; i < v.length; i++) {
    const ch = v[i];
    if (q) {
      if (ch === q) q = null;
    } else if (ch === '"' || ch === "'") {
      q = ch;
    } else if (ch === "#" && (i === 0 || /\s/.test(v[i - 1]))) {
      break;
    }
    out += ch;
  }
  return out.trim();
}

function scalar(v) {
  v = stripComment(v);
  if (v.length >= 2 && v[0] === '"' && v.at(-1) === '"') return v.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  if (v.length >= 2 && v[0] === "'" && v.at(-1) === "'") return v.slice(1, -1).replace(/''/g, "'");
  return v;
}

export function parse(text) {
  const root = {};
  // stack entries: [indent, container, owner, key] — owner[key] is container
  const stack = [[-1, root, null, null]];
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim() || raw.trimStart().startsWith("#")) continue;
    const indent = raw.length - raw.replace(/^ +/, "").length;
    const line = raw.trim();
    while (stack.length > 1 && indent <= stack.at(-1)[0]) stack.pop();
    let [ind, cont, owner, okey] = stack.at(-1);
    if (line.startsWith("- ") || line === "-") {
      if (isObj(cont) && Object.keys(cont).length === 0 && owner !== null) {
        cont = [];
        owner[okey] = cont;
        stack[stack.length - 1] = [ind, cont, owner, okey];
      }
      if (Array.isArray(cont)) cont.push(scalar(line.slice(2)));
      continue;
    }
    if (!isObj(cont)) continue;
    const m = line.match(/^([A-Za-z0-9_\-]+)\s*:(?:\s+(.*))?$/);
    if (!m) continue;
    const key = m[1];
    const rest = stripComment(m[2] || "");
    if (rest.startsWith("{") && rest.endsWith("}")) {
      const inner = {};
      for (const part of rest.slice(1, -1).split(",")) {
        const i = part.indexOf(":");
        if (i >= 0) inner[part.slice(0, i).trim()] = scalar(part.slice(i + 1));
      }
      cont[key] = inner;
    } else if (rest === "[]") {
      cont[key] = [];
    } else if (rest.startsWith("[") && rest.endsWith("]")) {
      cont[key] = rest.slice(1, -1).split(",").filter((x) => x.trim()).map(scalar);
    } else if (rest === "" || rest === "|" || rest === ">") {
      const child = {};
      cont[key] = child;
      stack.push([indent, child, cont, key]);
    } else {
      cont[key] = scalar(rest);
    }
  }
  return root;
}

export function lookup(data, dotted) {
  let cur = data;
  for (const part of dotted.split(".")) {
    if (!isObj(cur) || !(part in cur)) return null;
    cur = cur[part];
  }
  return cur;
}

/** Absolute path with symlinks resolved when the path exists (like Python's Path.resolve). */
export function resolvePath(p) {
  const abs = path.resolve(String(p));
  try {
    return fs.realpathSync(abs);
  } catch {
    return abs;
  }
}

/** [p, parent, grandparent, ..., filesystem root] */
export function ancestors(p) {
  const out = [p];
  let cur = p;
  for (;;) {
    const up = path.dirname(cur);
    if (up === cur) return out;
    out.push(up);
    cur = up;
  }
}

/**
 * Project root for a state dir: .longrun, .longrun/<slug>, or a custom state.dir.
 * The nearest ancestor that has a .ai/ folder (never $HOME, whose .ai/ is the global
 * config); otherwise the parent of the base state folder (.longrun/<slug> → project).
 */
export function projectRoot(stateDir) {
  const d = resolvePath(stateDir);
  const home = resolvePath(os.homedir());
  for (const a of ancestors(d)) {
    if (a !== home && isDir(path.join(a, ".ai"))) return a;
  }
  const parent = path.dirname(d);
  if (path.basename(parent) === ".longrun" || isFile(path.join(parent, "current"))) return path.dirname(parent);
  return parent;
}

export function get(dotted, root = null, dflt = null) {
  root = root || process.cwd();
  const home = os.homedir();
  for (const f of [path.join(root, ".ai/long-run.yml"), path.join(root, ".ai/long-run.yaml"),
    path.join(home, ".ai/long-run.yml"), path.join(home, ".ai/long-run.yaml")]) {
    if (!isFile(f)) continue;
    let v = null;
    try {
      v = lookup(parse(fs.readFileSync(f, "utf8")), dotted);
    } catch {
      v = null;
    }
    if (v !== null && v !== undefined && v !== "" && !(isObj(v) && Object.keys(v).length === 0)) return v;
  }
  return dflt;
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2);
  let root = null;
  const i = args.indexOf("--root");
  if (i >= 0) {
    root = args[i + 1];
    args.splice(i, 2);
  }
  if (!args.length) {
    console.log("usage: node config_get.mjs <section.key | key> [default] [--root DIR]");
    process.exit(1);
  }
  const v = get(args[0], root, args.length > 1 ? args[1] : "");
  console.log(v !== null && typeof v === "object" ? JSON.stringify(v) : String(v ?? ""));
}
