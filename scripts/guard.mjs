#!/usr/bin/env node
/**
 * Mechanical integrity checks for a smart-long-run run — what the agent's own "[x]" cannot vouch for.
 *
 * Usage:
 *   node guard.mjs seal  [dir] [--force --reason "..."]   record the contract and the baseline (at the gate)
 *   node guard.mjs check [dir] [--json | --markdown]      exit 0 = clean, 3 = blocking violations
 *   node guard.mjs ack   [dir] <violation id…> | --all-protected --reason "..."
 *
 * `seal` writes <state dir>/contract.lock.json: a hash of REQUEST.md (above "## Addendum"), a hash
 * of every criterion's text + verify method, and a baseline of the project — the git HEAD, or a
 * hash manifest of the protected files when there is no git history. `usage.mjs --check` and the
 * stop hook seal automatically once STATE.md says `gate: approved | assumed`.
 *
 * `check` reports:
 *   request_changed        REQUEST.md edited above "## Addendum"
 *   criterion_changed/…removed   an approved criterion's text or verify method changed after the gate
 *   protected:<path>       a test file that existed at the gate was modified or deleted
 *   skip:<path>            a skip / only marker was added (.skip(, xit(, @Disabled, pytest.mark.skip, t.Skip(…)
 *   unverified:<D#>        a criterion marked [x] whose verify is a command, with no passing record
 *                          from verify.mjs for its current text
 * Protected paths: config `integrity.protected_paths` (globs), default = common test locations.
 * `ack` accepts a protected / skip finding with a reason (a test that had to change because the
 * requirement did); it stays in the report. Contract changes and unverified criteria cannot be acked.
 *
 * This makes shortcuts visible, not impossible: the files live on the agent's machine. What it
 * removes is the silent version — a loosened test or an optimistic [x] now shows up in the report
 * and holds the stop hook.
 * Node.js 18+, built-in modules only.
 */
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { get as cfgGet, projectRoot, resolvePath } from "./config_get.mjs";
import { fmtLocal, isDir, isFile, isMain, isoLocal, parseArgs, readText } from "./lib.mjs";
import { parseDone, parseState } from "./state.mjs";
import { specEnv } from "./verify.mjs";
import { loadMeta } from "./session.mjs";
import { findStateDir } from "./statedir.mjs";
import { readRounds } from "./verification.mjs";

export const LOCK_FILE = "contract.lock.json";
export const EVIDENCE_FILE = "evidence.jsonl";
export const DEFAULT_PROTECTED = ["**/*.test.*", "**/*.spec.*", "**/*_test.*", "**/test_*.*", "**/*Test.*", "**/*Tests.*",
  "**/tests/**", "**/test/**", "**/__tests__/**", "**/spec/**"];
const TOOLING = /^(\.agents|\.ai|\.claude|\.gemini|\.codex)\//;
const IGNORE_DIRS = new Set([".git", "node_modules", "vendor", ".venv", "venv", "dist", "build", "target", ".next", "__pycache__", ".longrun"]);
const SKIP_RE = new RegExp([
  String.raw`\b(?:it|test|describe|context|suite)\.(?:skip|only|todo)\s*\(`,
  String.raw`\b(?:xit|xdescribe|xtest|xcontext|fit|fdescribe)\s*\(`,
  String.raw`@(?:Disabled|Ignore)\b`,
  String.raw`pytest\.mark\.(?:skip|skipif|xfail)`,
  String.raw`@unittest\.(?:skip|expectedFailure)`,
  String.raw`\bt\.Skip(?:f|Now)?\(`,
  String.raw`#\[ignore\]`,
  String.raw`markTest(?:Skipped|Incomplete)\(`,
].join("|"));
const UNACKABLE = new Set(["request_changed", "criterion_changed", "criterion_removed", "unverified", "rejected", "unreviewed", "env-changed",
  "corrected_unjudged", "request_gap", "contract_unreviewed"]);

const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
const fileSha = (f) => {
  try {
    return sha(fs.readFileSync(f)).slice(0, 16);
  } catch {
    return null;
  }
};

// ---------- globs ----------

export function globRe(g) {
  let re = "";
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === "*") {
      if (g[i + 1] === "*") {
        if (g[i + 2] === "/") {
          re += "(?:.*/)?";
          i += 2;
        } else {
          re += ".*";
          i += 1;
        }
      } else re += "[^/]*";
    } else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}

function protectedGlobs(root) {
  const v = cfgGet("integrity.protected_paths", root, null);
  const list = Array.isArray(v) ? v.map(String).filter(Boolean) : [];
  return list.length ? list : DEFAULT_PROTECTED;
}

const matcher = (globs) => {
  const res = globs.map(globRe);
  return (p) => res.some((r) => r.test(p));
};

// ---------- project baseline ----------

function git(root, args) {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  return { ok: r.status === 0, out: r.stdout || "" };
}
const nul = (s) => s.split("\0").filter(Boolean);
const lines = (s) => s.split("\n").map((x) => x.trim()).filter(Boolean);

/** Protected files under `root`, relative, forward slashes (no git needed). */
function walkProtected(root, isProtected, skipDir) {
  const out = [];
  const visit = (dir, rel) => {
    if (out.length > 20000) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (!IGNORE_DIRS.has(e.name) && !TOOLING.test(`${r}/`) && path.join(dir, e.name) !== skipDir) visit(path.join(dir, e.name), r);
      } else if (e.isFile() && isProtected(r)) out.push(r);
    }
  };
  visit(root, "");
  return out.sort();
}

/**
 * Every path already dirty/untracked at the seal (tooling dirs included — `.agents/` created by another tool's init
 * a minute before the seal is exactly the case), with a content fingerprint (null = missing/deleted).
 * `--untracked-files=all` lists the files inside untracked directories.
 */
function preexistingPaths(root, state) {
  const out = {};
  const r = git(root, ["status", "--porcelain", "-z", "--untracked-files=all"]);
  if (!r.ok) return out;
  const parts = r.out.split("\0");
  for (let i = 0; i < parts.length; i++) {
    const e = parts[i];
    if (e.length < 4) continue;
    const p = e.slice(3);
    if (e[0] === "R" || e[0] === "C") i++; // the next entry is the rename source
    if (state && (p === state || p.startsWith(state + "/"))) continue;
    if (Object.keys(out).length < 20000) out[p] = fileSha(path.join(root, p));
  }
  return out;
}

function baseline(root, stateBase, globs) {
  const isProtected = matcher(globs);
  const head = git(root, ["rev-parse", "--verify", "HEAD"]);
  if (head.ok && head.out.trim()) {
    // files that already differ from HEAD at the gate are not the run's doing: remember their content
    const dirty = {};
    // every file that already differs from HEAD at the gate, protected or not: the work of an earlier run left
    // uncommitted (all-tests-green listed 15 files of e2e-flows as its own, and credited them to its steps)
    const before = {};
    const state = path.relative(root, stateBase).split(path.sep).join("/");
    for (const p of lines(git(root, ["ls-files", "-m", "-d", "-o", "--exclude-standard"]).out)) {
      if (TOOLING.test(p) || (state && (p === state || p.startsWith(state + "/")))) continue;
      const sha = fileSha(path.join(root, p));
      if (isProtected(p)) dirty[p] = sha;
      if (Object.keys(before).length < 20000) before[p] = sha;
    }
    return { kind: "git", head: head.out.trim(), dirty, before, preexisting: preexistingPaths(root, state) };
  }
  const files = {};
  for (const p of walkProtected(root, isProtected, stateBase)) files[p] = fileSha(path.join(root, p));
  return { kind: "manifest", files };
}

// ---------- lock ----------

export function readLock(d) {
  try {
    const o = JSON.parse(readText(path.join(d, LOCK_FILE)));
    return o && typeof o === "object" ? o : null;
  } catch {
    return null;
  }
}

function requestSha(d) {
  const f = path.join(d, "REQUEST.md");
  if (!isFile(f)) return null;
  const text = readText(f);
  const i = text.search(/^## Addendum/m);
  return sha((i >= 0 ? text.slice(0, i) : text).replace(/\s+$/g, "")).slice(0, 16);
}

/** Hash of the SPEC.md "## Environment" lines (null when there are none). */
function envSha(d) {
  const e = specEnv(d);
  return e.length ? sha(e.map(([k, v]) => `${k}=${v}`).join("\n")).slice(0, 16) : null;
}

function appendLog(d, title, body = "") {
  const f = path.join(d, "LOG.md");
  if (!isFile(f)) return;
  try {
    fs.appendFileSync(f, `\n## ${fmtLocal()} — ${title}\n` + (body ? body + "\n" : ""), "utf8");
  } catch {
    /* ignore */
  }
}

/** The base state folder (".longrun"), which integrity scans never descend into. */
function stateBase(d, root) {
  let cur = resolvePath(d);
  while (path.dirname(cur) !== root && path.dirname(cur) !== cur) cur = path.dirname(cur);
  return cur;
}

/** Record the contract and the baseline. No-op when already sealed, unless `force`. */
export function seal(d, { force = false, reason = "" } = {}) {
  d = resolvePath(d);
  const old = readLock(d);
  if (old && !force) return { sealed: false, existing: true, lock: old };
  const root = projectRoot(d);
  const state = parseState(d);
  const globs = protectedGlobs(root);
  const criteria = {};
  // a provisional criterion keeps its sealed wording: a correction reaches the verifier as before / after
  for (const c of parseDone(d)) criteria[c.id] = { hash: c.hash, provisional: c.provisional, ...(c.provisional ? { text: c.text, verify: c.verify } : {}) };
  const lock = {
    version: 2,
    sealed_at: isoLocal(),
    gate: state.gate || "?",
    request_sha: requestSha(d),
    env_sha: envSha(d),
    criteria,
    protected: globs,
    baseline: baseline(root, stateBase(d, root), globs),
    acks: [],
    reseals: old ? [...(old.reseals || []), { at: isoLocal(), reason: reason || "(no reason given)" }] : [],
  };
  fs.writeFileSync(path.join(d, LOCK_FILE), JSON.stringify(lock, null, 1), "utf8");
  if (old) appendLog(d, "contract RE-SEALED", `Reason: ${reason || "(no reason given)"}. Only the user changes an approved contract.`);
  return { sealed: true, existing: false, lock };
}

const GATE_CLOSED = ["approved", "assumed", "aprovado", "assumido"];
export const gateClosed = (gate) => GATE_CLOSED.includes(String(gate || "").trim().toLowerCase());

/**
 * Seal once the gate is recorded and criteria exist. Returns true when it sealed now. A lock sealed by hand
 * before STATE.md said so (gate: pending) gets the gate recorded when it closes: same contract, same baseline.
 */
export function autoSeal(d) {
  const gate = String(parseState(d).gate || "").trim();
  const lock = readLock(d);
  if (lock) {
    if (gateClosed(gate) && !gateClosed(lock.gate)) {
      lock.gate_was = lock.gate;
      lock.gate = gate;
      lock.gate_at = isoLocal();
      fs.writeFileSync(path.join(d, LOCK_FILE), JSON.stringify(lock, null, 1), "utf8");
    }
    return false;
  }
  if (!gateClosed(gate)) return false;
  if (!parseDone(d).length) return false;
  return seal(d).sealed;
}

// ---------- evidence (written by verify.mjs) ----------

export function readEvidence(d) {
  const f = path.join(d, EVIDENCE_FILE);
  if (!isFile(f)) return [];
  const out = [];
  for (const line of readText(f).split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      /* skip */
    }
  }
  return out;
}

/** Map criterion id → its latest record. */
export function latestEvidence(d) {
  const m = new Map();
  for (const e of readEvidence(d)) if (e && e.id) m.set(e.id, e);
  return m;
}

// ---------- check ----------

function skipHits(text) {
  let n = 0;
  let sample = "";
  for (const line of text.split("\n")) {
    if (!SKIP_RE.test(line)) continue;
    n++;
    if (!sample) sample = line.trim().slice(0, 100);
  }
  return { n, sample };
}

const FINAL_STATUS = new Set(["DONE", "PARTIAL", "BLOCKED", "PAUSED", "PARCIAL", "BLOQUEADO", "PAUSADO", "CONCLUIDO", "CONCLUÍDO", "FEITO"]);

/**
 * When the run ended (ms), or null while it is still going. Only once the stop hook closed the turn in which the
 * run got its final status (`ended_at_turn_end`, usage.mjs checkpoint): from then on, test files changed later are
 * other work — another run in the same project, the user — and must not reopen this run's integrity findings
 * (datasul-consult: chat-web's new test file showed up as a blocking skip on the finished implementacao-plano).
 * A resumed run drops `ended`, so everything counts again.
 */
export function endedAt(d) {
  try {
    if (!FINAL_STATUS.has(String(parseState(d).status || "").toUpperCase())) return null;
    const meta = loadMeta(d);
    const t = meta.ended_at_turn_end ? Date.parse(meta.ended || "") : NaN;
    return Number.isFinite(t) ? t : null;
  } catch {
    return null;
  }
}

function projectFindings(root, lock, d, notes = []) {
  const out = [];
  const until = endedAt(d);
  // `ended` is stored to the second: give it a little slack
  const afterEnd = (p) => {
    if (until === null) return false;
    try {
      return fs.statSync(path.join(root, p)).mtimeMs > until + 2000;
    } catch {
      return false; // deleted: no time to go by, so it still counts
    }
  };
  const later = [];
  const keep = (p) => (afterEnd(p) ? (later.push(p), false) : true);
  const isProtected = matcher(lock.protected?.length ? lock.protected : DEFAULT_PROTECTED);
  const b = lock.baseline || {};
  // the run's state and the agents' own folders (an installed skill and its tests, hooks, memory) are not the project's code
  const inState = (p) => TOOLING.test(p) || resolvePath(path.join(root, p)).startsWith(stateBase(d, root) + path.sep);
  // how many lines a changed test lost: what separates "tests were added" from "tests were rewritten" in an ack
  const lost = (p) => {
    if (lock.baseline?.kind !== "git") return "";
    const n = parseInt(git(root, ["diff", "--numstat", "--relative", lock.baseline.head, "--", p]).stdout || "", 10);
    return n > 0 ? ` (${n} line(s) removed)` : n === 0 ? " (lines only added)" : "";
  };
  const changed = (p, how) => keep(p) && out.push({ id: `protected:${p}`, kind: "protected", detail: `test file ${how} since the gate${how === "modified" ? lost(p) : ""}` });
  const skip = (p, { n, sample }, how) => n && keep(p) && out.push({ id: `skip:${p}`, kind: "skip", detail: `${n} skip/only marker(s) ${how}: ${sample}` });
  const done = () => {
    const uniq = [...new Set(later)];
    if (uniq.length) notes.push(`ignored, changed after the run ended (${fmtLocal(new Date(until))}): ${uniq.slice(0, 5).join(", ")}${uniq.length > 5 ? ` … +${uniq.length - 5}` : ""}`);
    return out;
  };

  if (b.kind === "git") {
    const diff = git(root, ["diff", "--name-status", "--relative", "--no-renames", b.head]);
    if (!diff.ok) return [{ id: "baseline_missing", kind: "baseline", detail: `git cannot diff against the gate commit ${String(b.head).slice(0, 8)}` }];
    const dirty = b.dirty || {};
    for (const line of lines(diff.out)) {
      const [st, p] = line.split("\t");
      if (!p || !isProtected(p) || inState(p) || st === "A" || p in dirty) continue;
      changed(p, st === "D" ? "deleted" : "modified");
    }
    // test files that were untracked or already modified at the gate: git cannot diff them against
    // the gate, so they are compared with the content remembered then
    for (const [p, h] of Object.entries(dirty)) {
      if (inState(p)) continue;
      const now = fileSha(path.join(root, p));
      if (now === h) continue;
      changed(p, now === null ? "deleted" : "modified");
      if (now === null) continue;
      try {
        skip(p, skipHits(readText(path.join(root, p))), "in a test file changed since the gate");
      } catch {
        /* unreadable */
      }
    }
    // skip markers on added lines of tracked files
    let file = null;
    const added = new Map();
    for (const line of git(root, ["diff", "-U0", "--relative", "--no-renames", b.head]).out.split("\n")) {
      if (line.startsWith("+++ ")) file = line.startsWith("+++ b/") ? line.slice(6) : null;
      else if (file && line.startsWith("+") && !line.startsWith("+++")) added.set(file, (added.get(file) || "") + line.slice(1) + "\n");
    }
    for (const [p, text] of added) if (!inState(p) && !(p in dirty)) skip(p, skipHits(text), "added");
    // and anywhere in new, untracked test files
    for (const p of lines(git(root, ["ls-files", "-o", "--exclude-standard"]).out)) {
      if (!isProtected(p) || inState(p) || p in dirty) continue;
      try {
        skip(p, skipHits(readText(path.join(root, p))), "in a new test file");
      } catch {
        /* unreadable */
      }
    }
  } else if (b.kind === "manifest") {
    const now = new Set(walkProtected(root, isProtected, stateBase(d, root)));
    for (const [p, h] of Object.entries(b.files || {})) {
      if (!now.has(p)) changed(p, "deleted");
      else if (fileSha(path.join(root, p)) !== h) {
        changed(p, "modified");
        try {
          skip(p, skipHits(readText(path.join(root, p))), "in a modified test file");
        } catch {
          /* unreadable */
        }
      }
    }
    for (const p of now) {
      if (p in (b.files || {})) continue;
      try {
        skip(p, skipHits(readText(path.join(root, p))), "in a new test file");
      } catch {
        /* unreadable */
      }
    }
  }
  return done();
}

/**
 * { sealed, sealed_at, gate, baseline, violations: [{id, kind, detail, blocking, ackable, acked}],
 *   blocking, notes: [string], evidence: [record], reseals }
 */
/** A regular verification round judged this criterion (not carried) with its current wording and passed it. */
function judgedAsIs(d, c) {
  return readRounds(d).some((r) => !r.early && r.verdicts?.[c.id] === "PASSED" && !(c.id in (r.carried || {})) && r.hashes?.[c.id] === c.hash);
}

/**
 * Provisional criteria whose wording changed since the seal, with the sealed wording (null when the lock predates
 * version 2 and did not keep it): Map id → { before: {text, verify} | null, after: {text, verify}, judged }.
 */
export function correctedProvisional(d) {
  d = resolvePath(d);
  const out = new Map();
  const lock = readLock(d);
  if (!lock) return out;
  for (const c of parseDone(d)) {
    const sealed = lock.criteria?.[c.id];
    if (!sealed?.provisional || sealed.hash === c.hash) continue;
    out.set(c.id, { before: sealed.text != null ? { text: sealed.text, verify: sealed.verify || "" } : null,
      after: { text: c.text, verify: c.verify }, judged: judgedAsIs(d, c) });
  }
  return out;
}

export const stats = { checks: 0 };
export function check(d) {
  stats.checks++;
  d = resolvePath(d);
  const lock = readLock(d);
  if (!lock) return { sealed: false, violations: [], blocking: 0, notes: [], evidence: [], reseals: [] };
  const root = projectRoot(d);
  const found = [];
  const notes = [];

  if (lock.request_sha && requestSha(d) !== lock.request_sha) {
    found.push({ id: "request_changed", kind: "request_changed", detail: "REQUEST.md changed above \"## Addendum\" after the gate" });
  }
  if ("env_sha" in lock && envSha(d) !== lock.env_sha) {
    found.push({ id: "env-changed", kind: "env-changed", detail: "SPEC.md \"## Environment\" changed after the gate (it defines the environment of every verify command)" });
  }
  const crits = parseDone(d);
  const byId = new Map(crits.map((c) => [c.id, c]));
  for (const [id, sealed] of Object.entries(lock.criteria || {})) {
    const c = byId.get(id);
    if (!c) {
      // without a gate every criterion is provisional: removing one must not be the quiet way to a DONE
      if (sealed.provisional) found.push({ id: `provisional_removed:${id}`, kind: "provisional_removed", detail: "provisional criterion removed after the seal — put it back, or `guard.mjs ack` it with the reason (shown in the report)" });
      else found.push({ id: `criterion_removed:${id}`, kind: "criterion_removed", detail: "approved criterion no longer in DONE.md" });
    } else if (c.hash !== sealed.hash) {
      if (sealed.provisional) {
        notes.push(`provisional criterion corrected: ${id} (the report must say before / after / why)`);
        if (!judgedAsIs(d, c)) found.push({ id: `corrected_unjudged:${id}`, kind: "corrected_unjudged", detail: "provisional criterion corrected after the seal and no regular verification round has judged the new wording yet (`verification.mjs scope` gives the verifier the before / after)" });
      } else found.push({ id: `criterion_changed:${id}`, kind: "criterion_changed", detail: "text or verify method of an approved criterion changed after the gate" });
    }
  }
  const addedLater = crits.filter((c) => !(c.id in (lock.criteria || {}))).map((c) => c.id);
  if (addedLater.length) notes.push(`criteria added after the gate: ${addedLater.join(", ")}`);

  found.push(...projectFindings(root, lock, d, notes));

  const evidence = latestEvidence(d);
  for (const c of crits) {
    if (c.status !== "passed" || !c.command) continue;
    const e = evidence.get(c.id);
    if (!e) found.push({ id: `unverified:${c.id}`, kind: "unverified", detail: `marked [x] but \`verify.mjs ${c.id}\` never ran its command` });
    else if (e.hash !== c.hash) found.push({ id: `unverified:${c.id}`, kind: "unverified", detail: "marked [x] but its last verify.mjs record is for an earlier wording" });
    else if (e.exit !== 0) found.push({ id: `unverified:${c.id}`, kind: "unverified", detail: `marked [x] but its last verify.mjs run exited ${e.exit}` });
  }

  // independent verification (verification.mjs record): the latest round has the last word
  const last = readRounds(d).at(-1);
  if (last) {
    for (const c of crits) {
      const v = last.verdicts?.[c.id];
      if (c.status === "passed" && v && v !== "PASSED") {
        found.push({ id: `rejected:${c.id}`, kind: "rejected", detail: `marked [x] but verification round ${last.round} said ${v.replace("_", " ")} (${last.file}) — fix it and record a new round` });
      }
    }
    // early rounds judge part of the work while it runs: the last word belongs to a regular round
    const unjudged = crits.filter((c) => !last.verdicts?.[c.id]).map((c) => c.id);
    if (crits.length && crits.every((c) => c.status === "passed") && (last.early || unjudged.length)) {
      found.push({ id: "unreviewed", kind: "unreviewed", detail: last.early
        ? `the latest verification round (${last.round}) is an early one — run the final round (\`verification.mjs scope\`, then \`record\`)`
        : `every criterion is [x] but no verification round judged ${unjudged.slice(0, 8).join(", ")}` });
    }
  } else if (crits.length && crits.every((c) => c.status === "passed")) {
    found.push({ id: "unreviewed", kind: "unreviewed", detail: "every criterion is [x] but no independent verification round was recorded (`verification.mjs record`)" });
  }
  // the latest regular round read the request sentence by sentence: what it found uncovered or unmet holds DONE
  const lastRegular = readRounds(d).findLast((r) => !r.early);
  if (lastRegular?.request?.length) {
    found.push({ id: "request_gap", kind: "request_gap", detail: `verification round ${lastRegular.round} found request sentences not covered or not met: ` +
      `${lastRegular.request.slice(0, 4).map((x) => `"${x.slice(0, 120)}"`).join("; ")}${lastRegular.request.length > 4 ? ` (+${lastRegular.request.length - 4})` : ""} — give each a criterion, then record a new round` });
  }
  // no gate: the contract was never read by anyone but its author — a contract round must review it (lock version 2+)
  const verifierOn = !["false", "no", "off", "0", "nao", "não"].includes(String(cfgGet("verification.independent_verifier", root, true)).trim().toLowerCase());
  if ((lock.version || 1) >= 2 && /^(assumed|assumido)$/i.test(String(lock.gate || "")) && verifierOn && !isFile(path.join(d, "verification", "contract.json"))) {
    found.push({ id: "contract_unreviewed", kind: "contract_unreviewed", detail: "gate: assumed and no contract round recorded — spawn the verifier on REQUEST/SPEC/DONE and `verification.mjs contract` (references/verifier.md)" });
  }

  const acks = new Map((lock.acks || []).map((a) => [a.id, a]));
  const violations = found.map((v) => {
    const ackable = !UNACKABLE.has(v.kind) && v.kind !== "baseline";
    const acked = ackable ? acks.get(v.id) || null : null;
    return { ...v, ackable, acked, blocking: !acked };
  });
  return {
    sealed: true, sealed_at: lock.sealed_at, gate: lock.gate,
    baseline: lock.baseline?.kind === "git" ? `git ${String(lock.baseline.head).slice(0, 8)}` : "file manifest (no git history)",
    violations, blocking: violations.filter((v) => v.blocking).length, notes,
    evidence: [...evidence.values()], reseals: lock.reseals || [],
  };
}

export function ack(d, id, reason, violations = null) {
  d = resolvePath(d);
  const lock = readLock(d);
  if (!lock) return { ok: false, error: "the contract is not sealed" };
  const v = (violations || check(d).violations).find((x) => x.id === id);
  if (!v) return { ok: false, error: `no current finding '${id}'` };
  if (!v.ackable) return { ok: false, error: `'${id}' cannot be acknowledged: fix it (contract changes go through the user; unverified criteria through verify.mjs)` };
  if (!reason || !reason.trim()) return { ok: false, error: "--reason is required" };
  lock.acks = [...(lock.acks || []).filter((a) => a.id !== id), { id, reason: reason.trim(), at: isoLocal() }];
  fs.writeFileSync(path.join(d, LOCK_FILE), JSON.stringify(lock, null, 1), "utf8");
  appendLog(d, `integrity ack: ${id}`, `Reason: ${reason.trim()}`);
  return { ok: true };
}

/** Acknowledge several findings at once: validated together (any bad id → nothing written), ONE log entry. */
export function ackMany(d, ids, reason, violations = null) {
  d = resolvePath(d);
  ids = [...new Set((ids || []).filter(Boolean))];
  if (!ids.length) return { ok: false, error: "no finding ids given" };
  if (ids.length === 1) return ack(d, ids[0], reason, violations);
  const lock = readLock(d);
  if (!lock) return { ok: false, error: "the contract is not sealed" };
  if (!reason || !reason.trim()) return { ok: false, error: "--reason is required" };
  const found = new Map((violations || check(d).violations).map((x) => [x.id, x]));
  for (const id of ids) {
    const v = found.get(id);
    if (!v) return { ok: false, error: `no current finding '${id}' (nothing acknowledged)` };
    if (!v.ackable) return { ok: false, error: `'${id}' cannot be acknowledged: fix it (contract changes go through the user; unverified criteria through verify.mjs) (nothing acknowledged)` };
  }
  const at = isoLocal();
  lock.acks = [...(lock.acks || []).filter((a) => !ids.includes(a.id)), ...ids.map((id) => ({ id, reason: reason.trim(), at }))];
  fs.writeFileSync(path.join(d, LOCK_FILE), JSON.stringify(lock, null, 1), "utf8");
  appendLog(d, `integrity ack: ${ids.length} findings`, `Reason: ${reason.trim()}\n${ids.map((id) => `- ${id}`).join("\n")}`);
  return { ok: true, ids };
}

// ---------- output ----------

/** One line for status.mjs / the stop hook. */
export function summaryLine(r) {
  if (!r.sealed) return "contract not sealed yet (it is sealed once gate is approved | assumed)";
  const acked = r.violations.length - r.blocking;
  if (!r.violations.length) return "clean";
  return `${r.blocking} blocking` + (acked ? `, ${acked} acknowledged` : "") + ": " +
    r.violations.filter((v) => v.blocking).slice(0, 8).map((v) => v.id).join(", ");
}

export function human(r) {
  if (!r.sealed) return "integrity: " + summaryLine(r);
  const out = [`integrity: sealed ${String(r.sealed_at).slice(0, 16).replace("T", " ")} (gate: ${r.gate}) · baseline ${r.baseline}`];
  for (const v of r.violations) {
    out.push(`  ${v.blocking ? "✖" : "⚠"} ${v.id} — ${v.detail}` + (v.acked ? ` — acknowledged: ${v.acked.reason}` : ""));
  }
  if (!r.violations.length) out.push("  no violations");
  for (const n of r.notes) out.push(`  note: ${n}`);
  for (const x of r.reseals) out.push(`  re-sealed ${String(x.at).slice(0, 16).replace("T", " ")}: ${x.reason}`);
  return out.join("\n");
}

function byReason(violations) {
  const m = new Map();
  for (const v of violations) (m.get(v.acked.reason) || m.set(v.acked.reason, []).get(v.acked.reason)).push(v);
  return m;
}

export function markdown(r) {
  const out = ["## Integrity", ""];
  if (!r.sealed) return out.concat("- **Contract:** not sealed — no mechanical check ran for this run").join("\n");
  out.push(`- **Contract sealed:** ${String(r.sealed_at).slice(0, 16).replace("T", " ")} (gate: ${r.gate}) · baseline ${r.baseline}`);
  for (const x of r.reseals) out.push(`- **Re-sealed** ${String(x.at).slice(0, 16).replace("T", " ")}: ${x.reason}`);
  if (!r.violations.length) out.push("- **Findings:** none — request and approved criteria unchanged, no pre-existing test changed, no skip marker added");
  else {
    out.push("- **Findings:**");
    for (const v of r.violations.filter((x) => !x.acked)) out.push(`  - ✖ \`${v.id}\` — ${v.detail}`);
    // one entry per reason: 27 copies of the same sentence hid which files had lost lines
    for (const [reason, list] of byReason(r.violations.filter((x) => x.acked))) {
      if (list.length === 1) out.push(`  - ⚠ \`${list[0].id}\` — ${list[0].detail} — acknowledged: ${reason}`);
      else {
        out.push(`  - ⚠ ${list.length} findings — acknowledged: ${reason}`);
        const rank = (v) => (/only added/.test(v.detail) ? 1 : 0);
        for (const v of [...list].sort((a, b) => rank(a) - rank(b))) out.push(`    - \`${v.id}\` — ${v.detail}`);
      }
    }
  }
  for (const n of r.notes) out.push(`- **Note:** ${n}`);
  if (r.evidence.length) {
    out.push("", "| Criterion | Command run by verify.mjs | Exit | When |", "|---|---|---|---|");
    for (const e of r.evidence) {
      out.push(`| ${e.id} | \`${String(e.cmd).replace(/\|/g, "\\|").slice(0, 80)}\` | ${e.exit} | ${String(e.at).slice(0, 16).replace("T", " ")} |`);
    }
  }
  return out.join("\n");
}

/**
 * Paths changed since the seal that match none of `allowed` (prefix, or glob when it has * or ?). The state dir and
 * pre-existing paths whose content is unchanged since the seal do not count.
 */
export function scope(d, allowed, { from } = {}) {
  d = resolvePath(d);
  const lock = readLock(d);
  if (!lock) return { ok: false, error: "the contract is not sealed" };
  const root = projectRoot(d);
  const b = lock.baseline || {};
  if (b.kind !== "git") return { ok: false, error: "scope needs a git baseline (the seal has none)" };
  const state = path.relative(root, stateBase(d, root)).split(path.sep).join("/");
  const notes = [];
  const pre = b.preexisting && typeof b.preexisting === "object" ? b.preexisting : null;
  if (!pre) notes.push("seal has no pre-existing list — counting every change");
  if (from && from.startsWith("-")) return { ok: false, error: `--from ${from}: a revision cannot start with "-"` };
  const base = from || b.head;
  if (from) notes.push(`comparing from ${from}, not the seal`);
  else {
    const log = git(root, ["log", "--format=%h %an", `${b.head}..HEAD`]).out.split("\n").map((l) => l.trim()).filter(Boolean);
    if (log.length) notes.push(`${log.length} commit(s) after the seal count as changes: ${log.join(", ")} — \`--from <rev>\` compares from another revision`);
  }
  const diff = git(root, ["-c", "core.quotePath=false", "diff", "--name-only", "-z", base]);
  // a bad --from (or a seal head gone from history) must not read as "nothing changed"
  if (!diff.ok) return { ok: false, error: `git diff ${base} failed — is it a revision of this repo?` };
  const changed = new Set([
    ...nul(diff.out),
    ...nul(git(root, ["-c", "core.quotePath=false", "ls-files", "-o", "-z", "--exclude-standard"]).out),
  ]);
  // an untracked file present at the seal and deleted since is in neither list above: count it as changed (deleted)
  if (pre) for (const [p, sha] of Object.entries(pre)) if (sha && fileSha(path.join(root, p)) === null) changed.add(p);
  const counted = [...changed].sort().filter((p) => {
    if (state && (p === state || p.startsWith(state + "/"))) return false;
    if (pre && Object.hasOwn(pre, p) && pre[p] === fileSha(path.join(root, p))) return false;
    return true;
  });
  const tests = allowed.map((g) => (/[*?]/.test(g) ? globRe(g).test.bind(globRe(g)) : (p) => p === g || p.startsWith(g.endsWith("/") ? g : g + "/")));
  const outside = counted.filter((p) => !tests.some((t) => t(p)));
  return { ok: outside.length === 0, changed: counted, outside, notes };
}

export function main(argv) {
  const [action, ...rest] = argv;
  let a;
  let pos;
  try {
    ({ opts: a, positionals: pos } = parseArgs(rest, {
      "--force": { name: "force", type: "bool" },
      "--reason": { name: "reason", type: "string", default: "" },
      "--all-protected": { name: "allProtected", type: "bool" },
      "--json": { name: "json", type: "bool" },
      "--from": { name: "from", type: "string", default: "" },
      "--markdown": { name: "markdown", type: "bool" },
    }));
  } catch (e) {
    console.error(`guard.mjs: ${e.message}`);
    return 2;
  }
  if (!["seal", "check", "ack", "scope"].includes(action)) {
    console.log("usage: node guard.mjs seal [dir] [--force --reason \"...\"]\n" +
      "       node guard.mjs check [dir] [--json | --markdown]\n       node guard.mjs ack [dir] <violation id…> | --all-protected --reason \"...\"\n" +
      "       node guard.mjs scope <state_dir> <path-prefix-or-glob…>   exit 1 when a file changed since the seal falls outside");
    return 1;
  }
  if (action === "scope") {
    const sd = pos.shift();
    const d = sd && isDir(sd) ? findStateDir(sd) : null;
    if (!d || !pos.length) {
      console.error("usage: node guard.mjs scope <state_dir> <path-prefix-or-glob…>");
      return 2;
    }
    const r = scope(d, pos, { from: a.from || undefined });
    if (r.error) {
      console.error(`[guard] ${r.error}`);
      return 2;
    }
    for (const n of r.notes) console.log(`note: ${n}`);
    if (!r.ok) {
      console.log(`scope: ${r.outside.length} changed file(s) outside ${pos.join(", ")}:\n${r.outside.map((p) => `  ${p}`).join("\n")}`);
      return 1;
    }
    console.log(`scope: ${r.changed.length} changed file(s), all inside ${pos.join(", ")}`);
    return 0;
  }
  // ack: every positional is a finding id, except an optional first one that is a directory (the state dir)
  let ids = [];
  let viol = null;
  if (action === "ack") {
    const dirArg = pos.length && isDir(pos[0]) ? pos.shift() : null;
    ids = pos;
    pos = dirArg ? [dirArg] : [];
  }
  const d = findStateDir(pos[0] || process.cwd());
  if (!d || !isDir(d)) {
    console.log("no long-run state (.longrun/…/STATE.md) here or above");
    return 1;
  }
  if (action === "seal") {
    if (a.force && !a.reason.trim()) {
      console.error("guard.mjs: --force needs --reason (who changed the contract and why)");
      return 2;
    }
    // the seal records an approved contract: before the user approves it there is nothing to seal
    const gate = parseState(d).gate;
    if (!gateClosed(gate) && !readLock(d)) {
      console.error(`guard.mjs seal: STATE.md says gate: ${gate || "(empty)"} — the contract is sealed once the user approves it. ` +
        "Record the approval first (`gate: approved`, or `assumed` when the user is away), then seal; " +
        "the stop hook and `usage.mjs --check` also seal it on their own as soon as the gate is recorded.");
      return 3;
    }
    const r = seal(d, { force: a.force, reason: a.reason });
    if (r.existing) console.log(`[guard] already sealed ${r.lock.sealed_at} — re-seal only when the user changed the contract: --force --reason "..."`);
    else console.log(`[guard] contract sealed: ${Object.keys(r.lock.criteria).length} criteria, baseline ${r.lock.baseline.kind}` +
      (r.lock.baseline.kind === "git" ? ` ${r.lock.baseline.head.slice(0, 8)}` : ` (${Object.keys(r.lock.baseline.files).length} protected file(s))`));
    return 0;
  }
  if (action === "ack") {
    if (a.allProtected) {
      // only the ones still blocking: re-acking would overwrite the earlier, specific reasons
      viol = check(d).violations;
      ids = [...new Set([...ids, ...viol.filter((v) => v.ackable && !v.acked && v.id.startsWith("protected:")).map((v) => v.id)])];
      if (!ids.length) {
        console.log("[guard] nothing to acknowledge — no unacknowledged protected: findings");
        return 0;
      }
    }
    if (!ids.length) {
      console.error("guard.mjs: ack needs a violation id (see `guard.mjs check`) or --all-protected");
      return 2;
    }
    const r = ackMany(d, ids, a.reason, viol);
    if (!r.ok) {
      console.error(`[guard] ${r.error}`);
      return 1;
    }
    console.log(`[guard] acknowledged ${ids.length === 1 ? ids[0] : ids.length + " findings"} — they stay in the report with their reason`);
    return 0;
  }
  const r = check(d);
  if (a.json) console.log(JSON.stringify(r, null, 2));
  else console.log(a.markdown ? markdown(r) : human(r));
  return r.blocking ? 3 : 0;
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
