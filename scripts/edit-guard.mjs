#!/usr/bin/env node
/**
 * PreToolUse hook: the main session may not write the files of a step that DONE.md lets run in parallel —
 * those belong to the subagents `plan.mjs start` hands them to. One script, three agents:
 *
 *   agent         tools checked                                   a subagent's call        deny
 *   Claude Code   Write Edit MultiEdit NotebookEdit Bash          carries agent_id         hookSpecificOutput deny
 *   Codex         apply_patch (Edit/Write) Bash/shell             carries agent_id, or     hookSpecificOutput deny
 *                                                                 its own thread id
 *   Antigravity   write_file edit_file … run_command              its own conversationId   {"decision":"deny"}
 *
 * Gemini CLI is left out: its subagents run in the main session's hooks with nothing that tells them apart.
 * Letting a call through prints nothing (in Antigravity `{}` would deny; "allow" would skip the user's
 * permission prompts).
 *
 * Usage (installed by install-hook.sh):  node edit-guard.mjs --env claude-code | codex | antigravity  < payload
 *
 * It acts only for the session that owns an IN_PROGRESS run (session.mjs), and only on a step that
 *   - shares a parallel group of DONE.md's schedule with another step (inParallelGroup), and
 *   - is not done, and has no valid `deviation:` in LOG.md (the only valid one: subagents cannot be used).
 * The step's files are its `files:` plus the test files named after them (test_x.py for x.py).
 * It also denies the main session a test/build/lint command not run through quiet.mjs (loudCommand;
 * `limits.quiet_commands: false` turns it off) — docs/specs/main-context.md — and a shell loop that polls with
 * sleep (pollingLoop; `limits.no_polling: false` turns it off): ~50 such loops of up to 10 min held the main
 * session in 20 runs, while a background command notifies when it ends — docs/specs/speed-and-cost.md.
 * Bash commands are checked for redirections (`> f`, `>> f`) and `tee f` only — a best effort.
 * Anything unexpected lets the call through: a broken guard must never block the agent.
 * Node.js 18+, built-in modules only.
 */
import fs from "node:fs";
import path from "node:path";
import { isMain, SCRIPTS_DIR } from "./lib.mjs";
import { deviations, inParallelGroup } from "./plan.mjs";
import { get as cfgGet, projectRoot } from "./config_get.mjs";
import { parsePlan, parseState, runStatus } from "./state.mjs";
import { findAllStateDirs, runOfSession } from "./statedir.mjs";
import { ownedRun } from "./stop-hook.mjs";
import { globRe } from "./waves.mjs";

const WRITE_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);
const SHELL_TOOLS = new Set(["Bash", "shell", "local_shell", "exec_command", "unified_exec", "run_command", "run_shell_command"]);
const PATH_KEYS = ["file_path", "notebook_path", "Path", "TargetFile", "AbsolutePath", "FilePath", "path"];

/** Files named by an apply_patch envelope (Codex), wherever it appears. */
function patchFiles(text) {
  return [...String(text || "").matchAll(/^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+?)\s*$/gm)].map((m) => m[1]);
}

/** Files a shell command would write: `> f`, `>> f`, `tee f`, an inline apply_patch — a best effort. */
function shellFiles(cmd) {
  const out = [];
  for (const m of cmd.matchAll(/(?:^|[^<>&0-9])>{1,2}\s*(['"]?)([^\s'";|&<>()]+)\1/g)) out.push(m[2]);
  for (const m of cmd.matchAll(/\btee\s+(?:-a\s+)?(['"]?)([^\s'";|&<>()]+)\1/g)) out.push(m[2]);
  out.push(...patchFiles(cmd));
  return out.filter((p) => !/^\/dev\//.test(p) && p !== "&1" && p !== "&2");
}

// options a package manager takes before the script or tool (`pnpm --filter web test`, `yarn workspace web test`)
const PM = String.raw`(npm|pnpm|yarn|bun)(\s+(-r|-w|--recursive|((--filter|-F|--workspace|-C|--dir|--prefix)[=\s]|workspace\s+)\S+))*`;
// what only launches the tool that follows: `npx jest`, `pnpm vitest`, `uv run pytest`, `./node_modules/.bin/tsc`
const WRAPPER = new RegExp(String.raw`^((npx|bunx)(\s+(-y|--yes|--no-install))*\s+|${PM}(\s+exec(\s+--)?)?\s+(?=(jest|vitest|tsc|eslint|playwright|cypress|turbo|nx)(?![\w-]))|${PM}\s+exec(\s+--)?\s+|(uv|poetry|pdm|pipenv)\s+run\s+|bundle\s+exec\s+|(\S*\/)?(node_modules|vendor)\/(\.bin|bin)\/)`);
const TASK = "(test|build|lint|typecheck|e2e|bench)";
const HEAVY = [
  new RegExp(String.raw`^${PM}\s+(run\s+)?${TASK}(?![\w-])`),
  /^(jest|vitest|tsc|eslint|phpunit|playwright\s+test|cypress\s+run)(?![\w-])/,
  /^(python3?\s+-m\s+)?pytest(?![\w-])/,
  /^node\s+(\S+\s+)*--test(?![\w-])/,
  /^(mvn|\.\/mvnw)\s+(\S+\s+)*(compile|test|package|verify|install|deploy|integration-test)(?![\w-])/,
  /^(gradle|\.\/gradlew)\s+(\S+\s+)*(:?[\w-]+:)*(test|build|check|assemble|lint)(?![\w-])/,
  /^(cargo|go|dotnet)\s+(test|build|clippy|bench)(?![\w-])/,
  /^make\s+(\S+\s+)*((test|build|lint|bench)|check(?![\w-]))/,
  /^docker(\s+compose|-compose)?\s+build(?![\w-])/,
  new RegExp(String.raw`^composer\s+(run(-script)?\s+)?${TASK}(?![\w-])`),
  new RegExp(String.raw`^turbo\s+(run\s+)?${TASK}(?![\w-])`),
  new RegExp(String.raw`^nx\s+((run-many|affected)\s+(\S+\s+)*(-t|--targets?)[=\s]\s*|run\s+[\w@/.-]+:)?${TASK}(?![\w-])`),
];

/** The first test/build/lint command whose whole output would land in the context, or null — a best effort. */
export function loudCommand(cmd) {
  const quoted = [];
  const bare = String(cmd)
    .replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2(?=\n|$)/g, "") // heredoc bodies
    .replace(/'([^']*)'|"((?:[^"\\]|\\.)*)"/g, (_, a, b) => `"${quoted.push(a ?? b) - 1}"`); // quoted text is data, not a command
  for (const part of bare.split(/&&|\|\||;|\n/)) {
    const shown = part.trim().replace(/"(\d+)"/g, (_, i) => `"${quoted[i]}"`);
    let c = part.trim().replace(/^[({]\s*/, "").replace(/^((\w+=\S*|time|env|nohup|timeout\s+\S+)\s+)+/, "");
    if (/quiet\.mjs|\s--(version|help)\b/.test(c)) continue;
    if (/\|\s*(tail|head|grep|rg|wc)\b/.test(c) || /(^|[^0-9<>])(1|&)?>{1,2}\s*(?![&\s])\S/.test(c)) continue; // cut, or in a file
    const sh = /^(\S*\/)?(ba|z|da)?sh\s+(-\w+\s+)*-\w*c\s+"(\d+)"/.exec(c); // `bash -lc '…'`: the quoted text is the command
    if (sh) {
      if (loudCommand(quoted[sh[4]])) return shown;
      continue;
    }
    for (let prev; prev !== c; ) [prev, c] = [c, c.replace(WRAPPER, "")];
    if (HEAVY.some((re) => re.test(c))) return shown;
  }
  return null;
}

/** The loop in `cmd` that waits by sleeping (`for`/`while`/`until` … `sleep`), or null. Quoted text is data. */
export function pollingLoop(cmd) {
  const bare = String(cmd || "")
    .replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2(?=\n|$)/g, "")
    .replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, '""');
  const m = bare.match(/(?:^|[;&|\n({]\s*)((?:for|while|until)\b[\s\S]*\bdone\b)/); // the last `done`: `grep -q done` may come first
  return m && /\bsleep\s+\d/.test(m[1]) ? m[1].replace(/\s+/g, " ").slice(0, 80) : null;
}

/** A shell tool's command as one string: Codex may send argv (`["bash","-lc",script]` or `["npm","test"]`). */
function commandText(command) {
  if (!Array.isArray(command)) return String(command);
  const script = /(^|\/)(ba|z|da)?sh$/.test(command[0]) && /^-\w*c$/.test(command[1] || "");
  return script ? String(command[2] ?? "") : command.join(" ");
}

/** Paths a tool call would write, as given (absolute or relative). */
export function targets(tool, input = {}) {
  const inp = input && typeof input === "object" ? input : {};
  if (SHELL_TOOLS.has(tool)) {
    const c = inp.command ?? inp.CommandLine ?? inp.cmd ?? "";
    return shellFiles(Array.isArray(c) ? c.join(" ") : String(c));
  }
  if (tool === "apply_patch" || ((tool === "Edit" || tool === "Write") && !inp.file_path)) {
    const named = patchFiles(inp.command ?? inp.patch ?? inp.input ?? "");
    if (named.length) return named;
  }
  const known = WRITE_TOOLS.has(tool) || /^(write|edit|multi_edit|create|replace|multi_replace|delete)_/.test(tool || "");
  if (!known) return [];
  return [PATH_KEYS.map((k) => inp[k]).find((v) => typeof v === "string" && v)].filter(Boolean);
}

/** Hook payload → { env, sessionId, transcript, base, cwd, agent, tool, input } in one shape. */
export function normalize(payload, envFlag = null, environ = process.env) {
  const p = payload && typeof payload === "object" ? payload : {};
  const env = envFlag || ("toolCall" in p || "conversationId" in p ? "antigravity" : "turn_id" in p ? "codex" : "claude-code");
  if (env === "antigravity") {
    const call = p.toolCall && typeof p.toolCall === "object" ? p.toolCall : {};
    return { env, sessionId: p.conversationId || null, transcript: p.transcriptPath || null, agent: null,
      base: (Array.isArray(p.workspacePaths) && p.workspacePaths[0]) || p.cwd || process.cwd(), cwd: p.cwd || null,
      tool: call.name || "", input: call.args || {} };
  }
  const base = env === "claude-code" ? environ.CLAUDE_PROJECT_DIR || p.cwd || process.cwd() : p.cwd || process.cwd();
  return { env, sessionId: p.session_id || null, transcript: p.transcript_path || null, agent: p.agent_id || null,
    base, cwd: p.cwd || null, tool: p.tool_name || "", input: p.tool_input || {} };
}

/** What to print: nothing lets the call through; otherwise the agent's own "deny". */
export function answer(env, reason) {
  if (!reason) return "";
  if (env === "antigravity") return JSON.stringify({ decision: "deny", reason });
  return JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } });
}

const stemOf = (x) => path.basename(x).replace(/\.[^.]*$/, "").replace(/^test_|_test$|\.(spec|test)$/g, "").toLowerCase();

/** Monorepo package of a path (apps/web, packages/shared), or "" outside one: a test only matches a step's file in its own package. */
const MONO = new Set(["apps", "packages", "libs", "services", "modules", "crates", "plugins"]);
const pkgOf = (x) => {
  const parts = x.split("/");
  return parts.length > 2 && MONO.has(parts[0]) ? parts.slice(0, 2).join("/") : "";
};
const samePackage = (a, b) => pkgOf(a) === pkgOf(b);

/** The protected step a project-relative path belongs to, or null. */
export function ownerOf(d, rel) {
  const plan = parsePlan(d);
  const devs = deviations(d);
  for (const t of plan.tasks) {
    if (t.status === "done" || !t.files.length) continue;
    if (devs.some((x) => x.valid && x.text.includes(t.id))) continue;
    const mine = t.files.some((g) => globRe(g).test(rel)) ||
      (/(^|\/)(tests?|__tests__|spec)\/|(^|\/)test_|_test\.|\.(spec|test)\./.test(rel) &&
        t.files.some((g) => {
          const lit = g.replace(/[*?{].*$/, "");
          const s = stemOf(lit);
          // a test named after the step's file, in the same package: index.spec.ts in packages/shared is not apps/web/index.html's
          return s.length > 2 && stemOf(rel) === s && samePackage(lit, rel);
        }));
    if (mine && inParallelGroup(d, t)) return t;
  }
  return null;
}

/** The deny reason for this payload, or null to let it through. */
export function decide(payload, environ = process.env, envFlag = null) {
  const n = normalize(payload, envFlag, environ);
  if (n.agent) return null; // a subagent: exactly who should write these files
  const files = targets(n.tool, n.input);
  const command = n.input?.command ?? n.input?.CommandLine ?? n.input?.cmd ?? "";
  const loud = SHELL_TOOLS.has(n.tool) ? loudCommand(commandText(command)) : null;
  const poll = SHELL_TOOLS.has(n.tool) ? pollingLoop(commandText(command)) : null;
  if ((!files.length && !loud && !poll) || !n.sessionId) return null;
  // Claude Code: same lookup as the stop hook (binds a session whose transcript shows the attach token).
  // Codex and Antigravity export the session id to the shell, so attach already registered the main
  // session — never bind here: a subagent's own thread/conversation must not become an owner.
  const d = n.env === "claude-code"
    ? ownedRun(n.base, { id: n.sessionId, provider: "claude", transcript: n.transcript })
    : runOfSession(findAllStateDirs(n.base), n.sessionId);
  if (!d || runStatus(parseState(d)) !== "IN_PROGRESS") return null;
  const root = projectRoot(d);
  if (poll && String(cfgGet("limits.no_polling", root, "true")) !== "false") {
    return `smart-long-run: \`${poll}\` polls with sleep and holds the main session while it waits. Start the long command in the ` +
      "background instead (Claude Code: Bash with run_in_background; Codex/Antigravity: a background terminal) and you are notified " +
      "when it ends — or wait on a condition with the Monitor tool. " +
      (n.env === "codex" ? "Waiting for subagents: `wait_agent` when the next step is blocked on the result. "
        : "Waiting for subagents needs nothing: end the turn, you are woken when they finish. ") +
      "Meanwhile do other work of the run.";
  }
  if (loud && String(cfgGet("limits.quiet_commands", root, "true")) !== "false") {
    return `smart-long-run: \`${loud.slice(0, 80)}\` would put its whole output in the main session's context, re-read by every later request. ` +
      `Run it as \`node ${path.join(SCRIPTS_DIR, "quiet.mjs")} ${d} -- <command>\`: full output in a file, failures and tail to you.`;
  }
  // realpath of the nearest existing ancestor (the file itself may not exist yet; /var vs /private/var on macOS)
  const real = (x) => {
    let cur = path.resolve(x);
    const rest = [];
    for (;;) {
      try {
        return path.join(fs.realpathSync(cur), ...rest);
      } catch {
        const up = path.dirname(cur);
        if (up === cur) return path.resolve(x);
        rest.unshift(path.basename(cur));
        cur = up;
      }
    }
  };
  for (const f of files) {
    const abs = path.isAbsolute(f) ? f : path.join(n.cwd || root, f);
    const rel = path.relative(real(root), real(abs)).split(path.sep).join("/");
    if (rel.startsWith("..") || rel.startsWith(".longrun/")) continue;
    const t = ownerOf(d, rel);
    if (!t) continue;
    const plan = parsePlan(d);
    const mates = plan.tasks.filter((x) => x.status !== "done" && x.id !== t.id && inParallelGroup(d, x)).map((x) => x.id);
    return `smart-long-run: ${rel} belongs to step ${t.id} (${t.criteria.join(", ")}), which DONE.md lets run in parallel` +
      (mates.length ? ` with ${mates.join(", ")}` : "") + ". The main session does not write it: run " +
      `\`plan.mjs start ${[t.id, ...mates].join(" ")}\` and spawn one subagent per brief it prints, all in one message. ` +
      `Only if subagents cannot be used here: \`plan.mjs start ${t.id} --by main --deviation "why"\`. ` +
      "Shared wiring (an index, a router, a CLI that imports them) is yours — keep it out of the steps' files:.";
  }
  return null;
}

export function main(argv = process.argv.slice(2)) {
  const i = argv.indexOf("--env");
  const envFlag = i >= 0 && ["claude-code", "codex", "antigravity"].includes(argv[i + 1]) ? argv[i + 1] : null;
  let payload = {};
  try {
    payload = JSON.parse(fs.readFileSync(0, "utf8")) || {};
  } catch {
    payload = {};
  }
  let reason = null;
  let env = envFlag;
  try {
    env = normalize(payload, envFlag).env;
    reason = decide(payload, process.env, envFlag);
  } catch {
    reason = null;
  }
  const out = answer(env, reason);
  if (out) console.log(out);
  return 0;
}

if (isMain(import.meta.url)) process.exitCode = main();
