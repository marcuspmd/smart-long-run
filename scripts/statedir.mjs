/** Locate smart-long-run state folders (.longrun, .longrun/<slug>, or a custom state.dir). */
import fs from "node:fs";
import path from "node:path";
import { ancestors, get as cfgGet, resolvePath } from "./config_get.mjs";
import { isDir, isFile, readText } from "./lib.mjs";
import { currentSession, hasSession, loadMeta } from "./session.mjs";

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
      dirs.push(...subdirs(base).filter(isRun));
    }
    if (dirs.length) return dirs;
  }
  return [];
}

const isRun = (d) => path.basename(d) !== "archive" && isFile(path.join(d, "STATE.md"));

/** [in progress (1|0), STATE.md mtime] — the order runs are preferred in when several match. */
function rank(d) {
  try {
    const f = path.join(d, "STATE.md");
    const st = readText(f);
    const active = /^\s*status\s*:\s*(IN_PROGRESS|EM_ANDAMENTO)\b/m.test(st) ? 1 : 0;
    return [active, fs.statSync(f).mtimeMs];
  } catch {
    return [0, 0];
  }
}

const byRank = (a, b) => {
  const [ka, kb] = [rank(a), rank(b)];
  return kb[0] - ka[0] || kb[1] - ka[1];
};

/** The run that `sessionId` is attached to, among `dirs` (an unfinished one first), or null. */
export function runOfSession(dirs, sessionId) {
  if (!sessionId) return null;
  return dirs.filter((d) => hasSession(loadMeta(d), sessionId)).sort(byRank)[0] || null;
}

/**
 * The state directory for `start` (a state dir, a slug, or any folder inside the project), or null.
 * Inside a project with several runs: $LONGRUN_RUN, then the run the current agent session is
 * attached to, then the `current` pointer, then an unfinished run, then the most recent one.
 */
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
      const runs = subdirs(base).filter(isRun);
      // explicit choice for this shell
      const wanted = process.env.LONGRUN_RUN;
      if (wanted) {
        const hit = [path.join(base, wanted), resolvePath(wanted)].find(isRun);
        if (hit) return hit;
      }
      // the run this agent session is attached to (parallel runs: each session sees its own)
      const mine = runOfSession(runs, currentSession()?.id);
      if (mine) return mine;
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
      if (runs.length) return runs.sort(byRank)[0];
    }
  }
  return null;
}
