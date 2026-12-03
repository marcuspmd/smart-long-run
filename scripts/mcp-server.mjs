#!/usr/bin/env node
/**
 * MCP server for smart-long-run (stdio, JSON-RPC 2.0, one message per line). Node.js 18+, built-in modules only.
 *
 * What it gives any MCP client (Claude Code, Gemini CLI, Codex, Antigravity, others):
 *   - a run as a **task** (`io.modelcontextprotocol/tasks` extension): `tasks/get` = where the run stands,
 *     `tasks/update` = a note to the agent (the dashboard's inbox), `tasks/result` = REPORT.md once it ended;
 *   - the same as tools, for clients without the extension: `longrun_status`, `longrun_note`;
 *   - `longrun_gate`: the questions of the gate (phase 1) or of an irreversible decision, asked as a form.
 *
 * Protocol versions. The 2026-07-28 revision is stateless: no handshake, each request carries its version and
 * client capabilities in `_meta`, `server/discover` describes the server, and a tool that needs the user answers
 * `resultType: "input_required"` with `inputRequests`; the client asks and retries the same call with
 * `inputResponses`. Older clients (2025-03-26 … 2025-11-25) still get `initialize` / `ping`, and the gate's form
 * goes to them as a server→client `elicitation/create` request when they declared `elicitation`. A client with
 * neither gets the questions as text and calls `longrun_gate` again with `answers` (recorded as relayed by the agent).
 * Field names of the 2026-07-28 revision were written from secondary sources: docs/mcp.md says which.
 *
 * State lives in the run's files, never in this process: any instance answers any request.
 *
 * Usage:
 *   node mcp-server.mjs [--project <dir>]      project root (default: $LONGRUN_PROJECT, then the working dir)
 * Install: bash install-mcp.sh (writes .mcp.json for Claude Code; --print for other agents).
 */
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import * as inbox from "./inbox.mjs";
import { SCRIPTS_DIR, isFile, isMain, isoLocal, parseArgs, readText } from "./lib.mjs";
import { appendEntry } from "./log.mjs";
import { progressLine, setStateSections } from "./plan.mjs";
import { parseState, runStatus } from "./state.mjs";
import { findAllStateDirs, findStateDir } from "./statedir.mjs";
import { summarize } from "./summary.mjs";

export const NAME = "smart-long-run";
export const STATELESS_VERSION = "2026-07-28";
export const VERSIONS = [STATELESS_VERSION, "2025-11-25", "2025-06-18", "2025-03-26"];
export const TASKS_EXT = "io.modelcontextprotocol/tasks";
const LEGACY_LATEST = "2025-11-25";
const POLL_MS = 30_000;
const MAX_QUESTIONS = 4;

const ERR = { parse: -32700, invalid: -32600, method: -32601, params: -32602, internal: -32603 };

class RpcError extends Error {
  constructor(code, message, data) {
    super(message);
    this.code = code;
    this.data = data;
  }
}
const bad = (msg) => new RpcError(ERR.params, msg);

function version() {
  try {
    const m = readText(path.join(SCRIPTS_DIR, "..", "SKILL.md")).match(/version:\s*"([^"]+)"/);
    return m ? m[1] : "0";
  } catch {
    return "0";
  }
}

// ---------------------------------------------------------------- runs

/** Every run of the project: [{slug, dir}]. */
export function listRuns(root) {
  return findAllStateDirs(root).map((dir) => ({ slug: slugOf(dir), dir }));
}

const slugOf = (dir) => {
  const st = parseState(dir);
  return st.run && path.basename(dir) === ".longrun" ? st.run : path.basename(dir);
};

/** The run named `run` (slug, task id or state dir) or, without one, the run the scripts would pick. Throws. */
export function resolveRun(root, run = null) {
  if (run) {
    const want = String(run).replace(/^longrun:/, "");
    const hit = listRuns(root).find((r) => r.slug === want || r.dir === path.resolve(root, want));
    if (hit) return hit.dir;
    const names = listRuns(root).map((r) => r.slug);
    throw bad(`no run "${want}" in ${root}` + (names.length ? ` — runs: ${names.join(", ")}` : " — no runs yet"));
  }
  const d = findStateDir(root);
  if (!d) throw bad(`no long-run run in ${root} (.longrun/<slug>/STATE.md)`);
  return d;
}

// ---------------------------------------------------------------- tasks

/** Run status → task status (the tasks extension's vocabulary). */
export const TASK_STATUS = {
  IN_PROGRESS: "working",
  WAITING_USER: "input_required",
  PAUSED: "input_required",
  DONE: "completed",
  PARTIAL: "completed",
  BLOCKED: "failed",
};

const mtime = (f) => {
  try {
    return new Date(fs.statSync(f).mtimeMs);
  } catch {
    return null;
  }
};

/** The task view of a run. */
export function taskOf(dir) {
  const s = summarize(dir);
  const status = TASK_STATUS[s.status] || "working";
  const c = s.criteria;
  const parts = [`${s.status} · phase ${s.phase}`, `criteria ${c.passed}/${s.total} passed`];
  const pl = progressLine(s.plan);
  if (pl) parts.push(pl);
  if (s.status === "PAUSED" && s.stop_reason && s.stop_reason !== "none") parts.push(s.stop_reason === "user" ? "paused by the user — resume when they say so" : `paused: ${s.stop_reason} — resume with a new budget`);
  else if (s.status === "WAITING_USER") parts.push("waiting for the user: answer in the session");
  else if (s.next_step) parts.push(`next: ${s.next_step.slice(0, 160)}`);
  const st = parseState(dir);
  const updated = mtime(path.join(dir, "STATE.md"));
  return {
    taskId: `longrun:${slugOf(dir)}`,
    status,
    statusMessage: parts.join(" · "),
    createdAt: toIso(st.started) || (updated && updated.toISOString()),
    lastUpdatedAt: updated ? updated.toISOString() : null,
    ttl: null,
    pollInterval: POLL_MS,
  };
}

/** "2026-11-15 12:00" (local) → ISO; null when unparseable. */
function toIso(s) {
  const m = String(s || "").match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (!m) return null;
  return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).toISOString();
}

const TERMINAL = new Set(["completed", "failed", "cancelled"]);

// ---------------------------------------------------------------- gate

/**
 * Validated questions: [{id, question, options: [{label, description}], recommended}] — ≤ 4, like the
 * agents' question tools. A question without options is free text.
 */
export function normalizeQuestions(qs, { allowEmpty = false } = {}) {
  if (qs == null && allowEmpty) return [];
  if (!Array.isArray(qs) || (!qs.length && !allowEmpty)) throw bad("`questions` must be a non-empty list (a contract gate may pass [])");
  if (qs.length > MAX_QUESTIONS) throw bad(`at most ${MAX_QUESTIONS} questions per call (ask a second round for the rest)`);
  const seen = new Set();
  return qs.map((q, i) => {
    if (!q || typeof q.question !== "string" || !q.question.trim()) throw bad(`questions[${i}].question is missing`);
    const id = String(q.id || `q${i + 1}`).replace(/[^A-Za-z0-9_]/g, "_");
    if (seen.has(id)) throw bad(`duplicate question id "${id}"`);
    seen.add(id);
    const options = (q.options || []).map((o) => (typeof o === "string" ? { label: o } : { label: String(o.label || ""), description: o.description || "" }))
      .filter((o) => o.label.trim());
    if (options.length === 1) throw bad(`questions[${i}] has a single option: give two or more, or none for free text`);
    return { id, question: q.question.trim(), options, recommended: options.length ? (q.recommended ?? options[0].label) : null };
  });
}

const APPROVE = "approve";
const APPROVE_OPTIONS = ["Approve — start the work", "Change something (say what in the comment)"];

/** The elicitation form for the questions (flat object of primitives, as elicitation requires). */
export function formSchema(questions, kind) {
  const properties = {};
  const required = [];
  for (const q of questions) {
    properties[q.id] = q.options.length
      ? { type: "string", title: q.question, enum: q.options.map((o) => o.label),
          enumNames: q.options.map((o) => (o.label === q.recommended ? `${o.label} (recommended)` : o.label)),
          description: q.options.filter((o) => o.description).map((o) => `${o.label}: ${o.description}`).join("\n") || undefined,
          default: q.recommended || undefined }
      : { type: "string", title: q.question };
    required.push(q.id);
  }
  if (kind === "contract") {
    properties[APPROVE] = { type: "string", title: "Approve the contract (requirements, done criteria, budget)?", enum: APPROVE_OPTIONS, default: APPROVE_OPTIONS[0] };
    required.push(APPROVE);
  }
  properties.comment = { type: "string", title: "Anything else? (optional)" };
  return { type: "object", properties, required };
}

function gateMessage(dir, kind, summary) {
  const head = kind === "contract" ? `Long run "${slugOf(dir)}" — contract gate` : `Long run "${slugOf(dir)}" — decision needed`;
  return summary ? `${head}\n\n${summary}` : head;
}

/** The elicitation request for a gate call. */
export function gateRequest(dir, args) {
  const kind = args.kind === "decision" ? "decision" : "contract";
  const questions = normalizeQuestions(args.questions, { allowEmpty: kind === "contract" });
  return { mode: "form", message: gateMessage(dir, kind, args.summary), requestedSchema: formSchema(questions, kind) };
}

/**
 * Record what the user answered. `response` is the client's elicitation result ({action, content}).
 * Writes LOG.md and gate.jsonl; a contract approved → STATE.md `gate: approved`. Returns the tool result.
 */
export function recordGate(dir, args, response, { via, now = new Date() } = {}) {
  const kind = args.kind === "decision" ? "decision" : "contract";
  const questions = normalizeQuestions(args.questions, { allowEmpty: kind === "contract" });
  const action = String(response?.action || "cancel");
  const content = response?.content && typeof response.content === "object" ? response.content : {};
  const entry = { at: isoLocal(now), kind, via, action, questions: questions.map((q) => q.id), answers: content };
  fs.appendFileSync(path.join(dir, "gate.jsonl"), JSON.stringify(entry) + "\n", "utf8");

  if (action !== "accept") {
    // "cancel" is also what a client sends when it cannot show the form (claude -p, no UI)
    const what = action === "decline" ? "declined by the user" : "dismissed, or the client could not show it";
    appendEntry(dir, `${kind} gate form ${what} (${via})`, "No answer: nothing in the contract changed.");
    return { action, approved: false, answers: {},
      text: `The form was ${what}. Nothing was recorded. Ask the same questions with your own question tool and call longrun_gate again with answers=…; ` +
        "if nobody answers, follow the skill: the gate is assumed (provisional criteria), a decision waits (WAITING_USER)." };
  }
  const missing = questions.filter((q) => !String(content[q.id] ?? "").trim()).map((q) => q.id);
  if (missing.length) throw bad(`no answer for: ${missing.join(", ")}`);
  for (const q of questions) {
    if (q.options.length && !q.options.some((o) => o.label === content[q.id])) throw bad(`answer to ${q.id} is not one of its options`);
  }
  const approved = kind === "contract" && content[APPROVE] === APPROVE_OPTIONS[0];
  const lines = questions.map((q) => `- ${q.question} → ${content[q.id]}`);
  if (kind === "contract") lines.push(`- Contract → ${content[APPROVE] ?? "(no answer)"}`);
  if (String(content.comment || "").trim()) lines.push(`- Comment: ${String(content.comment).trim()}`);
  const title = kind === "contract" ? (approved ? `gate: approved (${via})` : `gate: changes requested (${via})`) : `decision answered (${via})`;
  appendEntry(dir, title, lines.join("\n"));
  if (approved) setStateSections(dir, {}, { gate: "approved" });
  const next = kind === "contract"
    ? approved ? "Contract approved: record the budget in STATE.md if it changed, then phase 2." : "Changes requested: apply them to SPEC.md / DONE.md and call longrun_gate again."
    : "Act on the answer; log what you did.";
  return { action, approved, answers: content, text: `${title}\n${lines.join("\n")}\n\n${next}` };
}

// ---------------------------------------------------------------- tools

const RUN_ARG = { type: "string", description: "run slug (from longrun_status with all=true); default: the current run" };

export const TOOLS = [
  {
    name: "longrun_status",
    title: "Long run status",
    description: "Where a long run stands: status, phase, criteria passed/open, plan progress, next step. all=true lists every run of the project.",
    inputSchema: { type: "object", properties: { run: RUN_ARG, all: { type: "boolean" } } },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "longrun_note",
    title: "Note to a long run",
    description: "Leave a note for the agent working on a run (same as the dashboard): delivered without interrupting it. Extra context, never a contract change. Runs IN_PROGRESS, WAITING_USER or PAUSED only.",
    inputSchema: { type: "object", properties: { run: RUN_ARG, text: { type: "string", maxLength: inbox.MAX_TEXT } }, required: ["text"] },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: "longrun_gate",
    title: "Ask the user (gate or decision)",
    description: "Ask the user the gate questions of phase 1 (kind=contract: adds the approval question; an approval sets gate: approved) " +
      "or an irreversible decision (kind=decision), as a form the client shows. ≤ 4 questions, options with the recommended one first. " +
      "When the client cannot show forms the result lists the questions: ask them with your own question tool, then call again with `answers`.",
    inputSchema: {
      type: "object",
      properties: {
        run: RUN_ARG,
        kind: { type: "string", enum: ["contract", "decision"] },
        summary: { type: "string", description: "the contract summary (or the decision and its consequences), shown above the questions" },
        questions: {
          type: "array", maxItems: MAX_QUESTIONS,
          items: { type: "object", required: ["question"], properties: {
            id: { type: "string" }, question: { type: "string" }, recommended: { type: "string" },
            options: { type: "array", items: { anyOf: [{ type: "string" }, { type: "object", properties: { label: { type: "string" }, description: { type: "string" } }, required: ["label"] }] } },
          } },
        },
        answers: { type: "object", description: "only after asking with your own tool: {<question id>: answer, approve?: answer, comment?: text}", additionalProperties: { type: "string" } },
      },
      required: ["kind"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
];

const text = (t, structured) => ({ content: [{ type: "text", text: t }], ...(structured ? { structuredContent: structured } : {}), isError: false });

function statusText(s) {
  const c = s.criteria;
  const out = [`${s.run || slugOf(s.dir)}: ${s.status} · phase ${s.phase} · gate ${s.gate} · criteria ${c.passed}/${s.total} passed, ${c.failed} failed, ${c.pending} pending`];
  const pl = progressLine(s.plan);
  if (pl) out.push(`plan: ${pl}`);
  for (const x of s.open.slice(0, 10)) out.push(`  - ${x.id} [${x.status}] ${x.text.slice(0, 100)}`);
  if (s.in_progress) out.push(`in progress: ${s.in_progress.slice(0, 200)}`);
  if (s.next_step) out.push(`next step: ${s.next_step.slice(0, 200)}`);
  if (s.status === "PAUSED" && s.stop_reason && s.stop_reason !== "none") out.push(s.stop_reason === "user" ? "paused by the user — resume when they say so" : `paused: ${s.stop_reason}`);
  return out.join("\n");
}

const brief = (s) => ({ run: s.run || slugOf(s.dir), dir: s.dir, status: s.status, phase: s.phase, gate: s.gate, criteria: s.criteria, total: s.total,
  open: s.open.map((x) => ({ id: x.id, status: x.status, text: x.text })), plan: progressLine(s.plan) || null, in_progress: s.in_progress || null,
  next_step: s.next_step || null, stop_reason: s.stop_reason || null });

// ---------------------------------------------------------------- server

export class Server {
  /** `send(msg)` writes one JSON-RPC message to the client. */
  constructor({ root = process.cwd(), send, now = () => new Date() }) {
    this.root = path.resolve(root);
    this.send = send;
    this.now = now;
    this.client = null; // {protocolVersion, capabilities} from initialize (legacy clients)
    this.nextId = 1;
    this.waiting = new Map(); // id of a server→client request → {resolve, reject}
  }

  /** Handle one parsed message; resolves to the response (or null for notifications and responses). */
  async handle(msg) {
    if (!msg || typeof msg !== "object" || Array.isArray(msg) || msg.jsonrpc !== "2.0") {
      return { jsonrpc: "2.0", id: msg?.id ?? null, error: { code: ERR.invalid, message: "not a JSON-RPC 2.0 message" } };
    }
    if (!("method" in msg)) { // a response to one of our requests
      const w = this.waiting.get(msg.id);
      if (w) {
        this.waiting.delete(msg.id);
        if (msg.error) w.reject(new Error(msg.error.message || "client error"));
        else w.resolve(msg.result);
      }
      return null;
    }
    const isNotification = !("id" in msg);
    try {
      const result = await this.dispatch(msg.method, msg.params || {});
      return isNotification ? null : { jsonrpc: "2.0", id: msg.id, result };
    } catch (e) {
      if (isNotification) return null;
      const code = e instanceof RpcError ? e.code : ERR.internal;
      return { jsonrpc: "2.0", id: msg.id, error: { code, message: e.message, ...(e.data ? { data: e.data } : {}) } };
    }
  }

  /** {protocolVersion, capabilities} of the request: _meta (stateless) or the initialize handshake (legacy). */
  peer(params) {
    const meta = params?._meta && typeof params._meta === "object" ? params._meta : {};
    let v = null;
    let caps = null;
    for (const [k, val] of Object.entries(meta)) {
      if (/protocolversion$/i.test(k)) v = val;
      if (/(client)?capabilities$/i.test(k) && val && typeof val === "object") caps = val;
    }
    return { protocolVersion: v || this.client?.protocolVersion || null, capabilities: caps || this.client?.capabilities || {}, stateless: !!v && v >= STATELESS_VERSION };
  }

  capabilities() {
    return {
      tools: { listChanged: false },
      extensions: { [TASKS_EXT]: { methods: ["tasks/get", "tasks/update", "tasks/result", "tasks/list"] } },
    };
  }

  describe() {
    return {
      supportedVersions: VERSIONS,
      capabilities: this.capabilities(),
      serverInfo: { name: NAME, title: "smart-long-run", version: version() },
      instructions: "Long runs of this project (.longrun/). longrun_status / tasks/get: where a run stands. longrun_note / tasks/update: a note to the agent. " +
        "longrun_gate: ask the user the gate or a decision as a form.",
    };
  }

  async dispatch(method, params) {
    switch (method) {
      case "initialize": {
        const asked = params.protocolVersion;
        const protocolVersion = VERSIONS.includes(asked) && asked !== STATELESS_VERSION ? asked : LEGACY_LATEST;
        this.client = { protocolVersion, capabilities: params.capabilities || {} };
        const d = this.describe();
        return { protocolVersion, capabilities: d.capabilities, serverInfo: d.serverInfo, instructions: d.instructions };
      }
      case "notifications/initialized":
      case "notifications/cancelled":
        return null;
      case "ping":
        return {};
      case "server/discover":
        return this.describe();
      case "tools/list":
        return { tools: TOOLS };
      case "tools/call":
        return this.callTool(params);
      case "tasks/list":
        return { tasks: listRuns(this.root).map((r) => taskOf(r.dir)) };
      case "tasks/get":
        return { task: taskOf(this.taskDir(params)) };
      case "tasks/result": {
        const dir = this.taskDir(params);
        const t = taskOf(dir);
        if (!TERMINAL.has(t.status)) throw bad(`run is still ${t.status}: poll tasks/get`);
        const f = path.join(dir, "REPORT.md");
        return { task: t, content: [{ type: "text", text: isFile(f) ? readText(f) : statusText(summarize(dir)) }] };
      }
      case "tasks/update": {
        const dir = this.taskDir(params);
        const note = params.input?.note ?? params.input?.text ?? params.note ?? params.text ?? params.message;
        if (typeof note !== "string") throw bad("tasks/update needs input.note: the text of the note");
        const n = this.addNote(dir, note);
        return { task: taskOf(dir), note: n };
      }
      case "tasks/cancel":
        throw bad("a long run is not cancelled from MCP: say so in its session (it pauses with a report), or leave a note with tasks/update");
      default:
        throw new RpcError(ERR.method, `method not found: ${method}`);
    }
  }

  taskDir(params) {
    if (!params.taskId) throw bad("taskId is required (longrun:<slug>)");
    return resolveRun(this.root, params.taskId);
  }

  addNote(dir, note) {
    try {
      return inbox.add(dir, note, { now: this.now() });
    } catch (e) {
      throw bad(e.message);
    }
  }

  async callTool(params) {
    const args = params.arguments || {};
    switch (params.name) {
      case "longrun_status": {
        if (args.all) {
          const all = listRuns(this.root).map((r) => summarize(r.dir));
          if (!all.length) return text(`no long runs in ${this.root}`, { runs: [] });
          return text(all.map(statusText).join("\n\n"), { runs: all.map(brief) });
        }
        const s = summarize(resolveRun(this.root, args.run));
        return text(statusText(s), brief(s));
      }
      case "longrun_note": {
        const dir = resolveRun(this.root, args.run);
        const n = this.addNote(dir, args.text);
        return text(`note ${n.id} left for the agent of ${slugOf(dir)}; it arrives at its next tool call or step.`, { run: slugOf(dir), ...n });
      }
      case "longrun_gate":
        return this.gate(resolveRun(this.root, args.run), args, params);
      default:
        throw bad(`unknown tool: ${params.name}`);
    }
  }

  async gate(dir, args, params) {
    const req = gateRequest(dir, args); // validates the questions first
    const done = (r) => text(r.text, { run: slugOf(dir), kind: args.kind, action: r.action, approved: r.approved, answers: r.answers });

    // the agent asked with its own tool and relays the answers
    if (args.answers && typeof args.answers === "object") {
      return done(recordGate(dir, args, { action: "accept", content: args.answers }, { via: "relayed by the agent", now: this.now() }));
    }
    const peer = this.peer(params);
    // 2026-07-28: answer input_required; the client retries this call with inputResponses
    if (peer.stateless) {
      const responses = params.inputResponses || params._meta?.inputResponses;
      const r = responses && (responses.gate || Object.values(responses)[0]);
      if (r) return done(recordGate(dir, args, r.result || r, { via: "MCP form", now: this.now() }));
      return { resultType: "input_required", inputRequests: { gate: { method: "elicitation/create", params: req } } };
    }
    // older clients that declared elicitation: ask them now
    if (peer.capabilities?.elicitation) {
      const { mode, ...legacy } = req; // `mode` came later than 2025-06-18; form is the default
      const r = await this.request("elicitation/create", peer.protocolVersion >= "2025-11-25" ? req : legacy);
      return done(recordGate(dir, args, r, { via: "MCP form", now: this.now() }));
    }
    // no forms in this client
    const qs = normalizeQuestions(args.questions, { allowEmpty: args.kind !== "decision" });
    const lines = qs.map((q) => `- ${q.id}: ${q.question}` + (q.options.length ? ` [${q.options.map((o) => (o.label === q.recommended ? `${o.label} (recommended)` : o.label)).join(" | ")}]` : " (free text)"));
    if (args.kind !== "decision") lines.push(`- ${APPROVE}: Approve the contract? [${APPROVE_OPTIONS.join(" | ")}]`);
    return text(`This client cannot show forms. Ask the user these with your own question tool, then call longrun_gate again with the same arguments plus answers={id: chosen option}:\n${lines.join("\n")}`,
      { run: slugOf(dir), kind: args.kind, action: "ask_in_session", questions: qs });
  }

  /** A server→client request; resolves with its result. */
  request(method, params) {
    const id = `s${this.nextId++}`;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.send({ jsonrpc: "2.0", id, method, params });
    });
  }
}

/** Serve on stdin/stdout until stdin closes. */
export function serve({ root, input = process.stdin, output = process.stdout } = {}) {
  const send = (m) => output.write(JSON.stringify(m) + "\n");
  const server = new Server({ root, send });
  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  rl.on("line", (line) => {
    if (!line.trim()) return;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      send({ jsonrpc: "2.0", id: null, error: { code: ERR.parse, message: "parse error" } });
      return;
    }
    // concurrent: a gate waiting on the client must not block the client's answer to it
    server.handle(msg).then((res) => res && send(res), (e) => process.stderr.write(`[mcp-server] ${e.stack || e}\n`));
  });
  return new Promise((resolve) => rl.on("close", resolve));
}

if (isMain(import.meta.url)) {
  let a;
  try {
    a = parseArgs(process.argv.slice(2), { "--project": { name: "project", type: "string" } }).opts;
  } catch (e) {
    console.error(`mcp-server.mjs: ${e.message}`);
    process.exit(2);
  }
  serve({ root: a.project || process.env.LONGRUN_PROJECT || process.cwd() });
}
