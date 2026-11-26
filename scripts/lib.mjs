/** Small shared helpers for the smart-long-run scripts (Node.js 18+, built-in modules only). */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** True when the module at `url` is the script node was started with (Python's __name__ == "__main__"). */
export function isMain(url) {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(fileURLToPath(url)) === fs.realpathSync(path.resolve(process.argv[1]));
  } catch {
    return false;
  }
}

export const isFile = (p) => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};

export const isDir = (p) => {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
};

export const readText = (p) => fs.readFileSync(p, "utf8");

export const SCRIPTS_DIR = path.dirname(fileURLToPath(import.meta.url));

const pad = (n, w = 2) => String(n).padStart(w, "0");

/** Local time as "YYYY-MM-DD HH:MM" (the format of STATE.md / LOG.md dates). */
export function fmtLocal(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Local ISO 8601 with offset, like Python's datetime.astimezone().isoformat(timespec=...). */
export function isoLocal(d = new Date(), timespec = "seconds") {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? "+" : "-";
  const tz = `${sign}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`;
  let s = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (timespec === "seconds") s += `:${pad(d.getSeconds())}`;
  return s + tz;
}

/**
 * Minimal argv parser. `spec` maps every accepted flag (and alias) to
 * { name, type: "bool" | "string" | "list" | "rest" }; "list" repeats, "rest" takes the
 * following values until the next flag (argparse nargs="*"). Returns { opts, positionals }.
 * Unknown flags throw.
 */
export function parseArgs(argv, spec) {
  const opts = {};
  const positionals = [];
  for (const s of Object.values(spec)) {
    if (!(s.name in opts)) opts[s.name] = s.type === "bool" ? false : s.type === "list" || s.type === "rest" ? [] : s.default ?? null;
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const s = spec[a];
    if (!s) {
      if (a.startsWith("-") && a.length > 1) throw new Error(`unknown option: ${a}`);
      positionals.push(a);
      continue;
    }
    if (s.type === "bool") opts[s.name] = true;
    else if (s.type === "rest") {
      while (i + 1 < argv.length && !argv[i + 1].startsWith("-")) opts[s.name].push(argv[++i]);
    } else {
      if (i + 1 >= argv.length) throw new Error(`${a} needs a value`);
      const v = argv[++i];
      if (s.type === "list") opts[s.name].push(v);
      else opts[s.name] = v;
    }
  }
  return { opts, positionals };
}
