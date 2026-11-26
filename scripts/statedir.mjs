/** Locate smart-long-run state folders (.longrun, .longrun/<slug>, or a custom state.dir). */
import fs from "node:fs";
import path from "node:path";
import { ancestors, get as cfgGet, resolvePath } from "./config_get.mjs";
import { isDir, isFile, readText } from "./lib.mjs";

const stateDirName = (cand) => process.env.LONGRUN_DIR || cfgGet("state.dir", cand, null) || ".longrun";

const subdirs = (base) => {
  try {
    return fs.readdirSync(base).sort().map((n) => path.join(base, n)).filter(isDir);
  } catch {
    return [];
  }
};

/** All state directories: the one at `start`, or the base state dir and its per-run subfolders. */
export function findAllStateDirs(start) {
  const p = resolvePath(start);
  if (isFile(path.join(p, "STATE.md"))) return [p];
  for (const cand of ancestors(p)) {
    const base = path.join(cand, stateDirName(cand));
    const dirs = [];
    if (isDir(base)) {
      if (isFile(path.join(base, "STATE.md"))) dirs.push(base);
      for (const sub of subdirs(base)) {
        if (path.basename(sub) !== "archive" && isFile(path.join(sub, "STATE.md"))) dirs.push(sub);
      }
    }
    if (dirs.length) return dirs;
  }
  return [];
}

/** The state directory for `start` (a state dir, a slug, or any folder inside the project), or null. */
export function findStateDir(start) {
  const p = resolvePath(start);
  if (isFile(path.join(p, "STATE.md")) || isFile(path.join(p, "DONE.md"))) return p;
  let startName = path.basename(path.normalize(String(start)));
  if (startName === "." || startName === "..") startName = "";

  for (const cand of ancestors(p)) {
    const name = stateDirName(cand);
    for (const n of [...new Set([name, ".longrun"])]) {
      const base = path.join(cand, n);
      // start was a slug relative to the base dir
      if (startName && isFile(path.join(base, startName, "STATE.md"))) return path.join(base, startName);
      // flat state dir
      if (isFile(path.join(base, "STATE.md")) || isFile(path.join(base, "DONE.md"))) return base;
      // current pointer
      const cur = path.join(base, "current");
      if (isFile(cur)) {
        try {
          const slug = readText(cur).trim();
          if (slug && isFile(path.join(base, slug, "STATE.md"))) return path.join(base, slug);
        } catch {
          /* ignore */
        }
      }
      // per-run subfolders: prefer an IN_PROGRESS run, then the most recently modified
      const runs = subdirs(base).filter((s) => path.basename(s) !== "archive" && isFile(path.join(s, "STATE.md")));
      if (runs.length) {
        const key = (d) => {
          try {
            const f = path.join(d, "STATE.md");
            const st = readText(f);
            const active = st.includes("status: IN_PROGRESS") || st.includes("status: EM_ANDAMENTO") ? 1 : 0;
            return [active, fs.statSync(f).mtimeMs];
          } catch {
            return [0, 0];
          }
        };
        runs.sort((a, b) => {
          const [ka, kb] = [key(a), key(b)];
          return kb[0] - ka[0] || kb[1] - ka[1];
        });
        return runs[0];
      }
    }
  }
  return null;
}
