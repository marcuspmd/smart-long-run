/** Parsers for the run's state files (STATE.md, DONE.md). Accept the older Portuguese keys as well. */
import crypto from "node:crypto";
import path from "node:path";
import { isFile, readText } from "./lib.mjs";

const CRIT_RE = /^\s*-\s*\[(?<mark>[ xX!?])\]\s*(?<id>D\d+)\b(?<rest>.*)$/;
// fields after the criterion text: " | verify: …", " | after: D1, D3", " | files: src/a.ts, src/b/**", " | attempts: N"
const FIELDS_RE = /\s\|\s*(verify|verificar|after|depois|files|arquivos|attempts|tentativas|repeat)\s*:\s*/gi;
const FIELD_NAMES = { verificar: "verify", depois: "after", arquivos: "files", tentativas: "attempts" };
const ATTEMPTS_RE = /\|\s*(?:attempts|tentativas)\s*:\s*(\d+)\s*$/i;
const KV_RE = /^\s*([a-z_]+)\s*:\s*([^#\n]*?)\s*(?:#.*)?$/i;

// Portuguese aliases (state files written by earlier versions)
const KEY_ALIASES = { fase: "phase", rodada_verificacao: "verification_round", max_rodadas: "max_rounds",
  atualizado: "updated", motivo_parada: "stop_reason" };
export const STATUS_ALIASES = { EM_ANDAMENTO: "IN_PROGRESS", AGUARDANDO_USUARIO: "WAITING_USER",
  PARCIAL: "PARTIAL", BLOQUEADO: "BLOCKED", PAUSADO: "PAUSED", CONCLUIDO: "DONE", "CONCLUÍDO": "DONE", FEITO: "DONE" };
const SECTION_ALIASES = { "em andamento": "in progress", "próximo passo": "next step", "proximo passo": "next step" };
const MARKS = { " ": "pending", x: "passed", "!": "failed", "?": "disputed" };

export function parseState(d) {
  const state = {};
  const sections = {};
  let section = null;
  const f = path.join(d, "STATE.md");
  if (!isFile(f)) return state;
  for (const line of readText(f).split(/\r?\n/)) {
    if (line.startsWith("## ")) {
      section = line.slice(3).trim().toLowerCase();
      section = SECTION_ALIASES[section] || section;
      sections[section] = [];
      continue;
    }
    if (section) {
      if (line.trim()) sections[section].push(line.trim());
      continue;
    }
    const m = line.match(KV_RE);
    if (m) {
      const k = m[1].toLowerCase();
      state[KEY_ALIASES[k] || k] = m[2].trim();
    }
  }
  state._sections = sections;
  return state;
}

/** Status of the run, upper case, Portuguese aliases resolved ("?" when missing). */
export function runStatus(state) {
  const s = String(state.status || "?").toUpperCase();
  return STATUS_ALIASES[s] || s;
}

const squash = (s) => String(s).replace(/\s+/g, " ").trim();

/** Fingerprint of what a criterion demands: its text and its verification method. */
export const criterionHash = (text, verify) =>
  crypto.createHash("sha256").update(`${squash(text)}\n${squash(verify)}`).digest("hex").slice(0, 16);

/**
 * The command a criterion's `verify:` runs, when it is machine-checkable: the verify text starts
 * with a backticked command (`npm test`, optionally followed by words such as "exits 0").
 * Anything else — "open README.md and …", a measurement — is a manual check: null.
 */
export function verifyCommand(verify) {
  const m = String(verify || "").match(/^\s*`([^`]+)`/);
  return m ? m[1].trim() : null;
}

/**
 * Why a backticked `verify:` command would run truncated or broken, or null. Catches a backtick inside
 * the command (it ends the command early: web-admin's D20 ran a cut-off grep, exit 2) and unbalanced quotes.
 */
export function verifyLint(verify) {
  const v = String(verify || "");
  const cmd = verifyCommand(v);
  if (!cmd) return null;
  const after = v.replace(/^\s*`[^`]+`/, "");
  if (cmd.endsWith("\\") || /^[^\s.,;:)]/.test(after) || (after.match(/`/g) || []).length % 2) {
    return "a backtick inside the command ends it early — write the command without backticks (use quotes or a script)";
  }
  const bare = cmd.replace(/\\./g, "");
  const singles = (bare.replace(/"[^"]*"/g, "").match(/'/g) || []).length;
  const doubles = (bare.replace(/'[^']*'/g, "").match(/"/g) || []).length;
  if (singles % 2 || doubles % 2) return "unbalanced quotes in the command";
  return null;
}

/**
 * Split the part of a criterion line after its id into the text and its fields. The text ends at
 * the first " | <field>:" — a "|" inside the text (a shell pipe) is fine. `after:` and `files:` are
 * scheduling hints, not contract: they stay out of the hash, so they may change after the gate.
 */
function splitFields(rest) {
  const marks = [...rest.matchAll(FIELDS_RE)];
  const fields = {};
  marks.forEach((m, i) => {
    const name = FIELD_NAMES[m[1].toLowerCase()] || m[1].toLowerCase();
    const end = i + 1 < marks.length ? marks[i + 1].index : rest.length;
    if (!(name in fields)) fields[name] = rest.slice(m.index + m[0].length, end).trim();
  });
  return { body: marks.length ? rest.slice(0, marks[0].index) : rest, fields };
}

const listOf = (s, sep = /[,\s]+/) => String(s || "").split(sep).map((x) => x.replace(/^`|`$/g, "").trim())
  .filter((x) => x && !/^(none|nenhum|-|—)$/i.test(x));

/** `| repeat: N` — an integer 1–20; anything else is ignored. */
const parseRepeat = (v) => (/^\d{1,2}$/.test(String(v || "").trim()) && +v >= 1 && +v <= 20 ? +v : undefined);

export function parseDone(d) {
  const f = path.join(d, "DONE.md");
  const crits = [];
  if (!isFile(f)) return crits;
  const text = readText(f).replace(/<!--[\s\S]*?-->/g, ""); // ignore commented examples
  let section = "";
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("## ")) section = line.slice(3).trim();
    const m = line.match(CRIT_RE);
    if (!m) continue;
    const rest = m.groups.rest.trimEnd();
    const a = rest.match(ATTEMPTS_RE);
    const { body: raw, fields } = splitFields(rest);
    const verify = fields.verify || "";
    const body = raw.replace(/^[ —-]+|[ —-]+$/g, "");
    const repeat = parseRepeat(fields.repeat);
    crits.push({
      id: m.groups.id,
      section,
      after: listOf(fields.after).map((x) => x.toUpperCase()).filter((x) => /^D\d+$/.test(x)),
      files: listOf(fields.files, /\s*,\s*/),
      repeat,
      status: MARKS[m.groups.mark.toLowerCase()],
      attempts: a ? parseInt(a[1], 10) : 0,
      provisional: /\((provisional|provisório|provisorio)\)/i.test(rest),
      text: body,
      verify,
      command: verifyCommand(verify),
      hash: criterionHash(body, repeat ? `${verify} | repeat: ${repeat}` : verify), // repeat is part of the contract: dropping it must be seen
    });
  }
  return crits;
}

// ---------- PLAN.md ----------
// "## Stage 2 — Base UI · parallel"  (also Etapa / Fase / Wave, paralelo / sequencial)
const STAGE_RE = /^#{2,3}\s+(?:stage|etapa|fase|wave|onda)\s+(\d+)\s*[—–:-]\s*(.*?)(?:\s*[·|—–]|\s+-)\s*(parallel|sequential|paralel[oa]|sequencial|em paralelo|em sequência|em sequencia)(?:[\s,(:;]+[^·|—–]*|\s*[—–-]\s+.*)?$/i;
// strong separator first: the name is greedy, so the mode after the LAST "·" / "|" wins ("API — sequential — then UI · parallel")
const STAGE_STRONG_RE = /^#{2,3}\s+(?:stage|etapa|fase|wave|onda)\s+(\d+)\s*[—–:-]\s*(.*)\s*[·|]\s*(parallel|sequential|paralel[oa]|sequencial|em paralelo|em sequência|em sequencia)(?:[\s,(:;]+[^·|—–]*|\s*[—–-]\s+.*)?$/i;
const STAGE_LIKE_RE = /^#{2,3}\s+(?:stage|etapa|fase|wave|onda)\s+\d+/i;
// "- [ ] T2.1 Header with the co-branding (D1) | files: src/Header* | by: subagent"
const TASK_RE = /^(?<ind>\s*)-\s*\[(?<mark>[ xX~!])\]\s*(?<id>T\d+(?:\.\d+)*)\b\s*(?<rest>.*)$/;
const TASK_FIELDS_RE = /\s\|\s*(files|arquivos|by|por|after|depois)\s*:\s*/gi;
const TASK_MARKS = { " ": "pending", "~": "active", x: "done", "!": "failed" };
export const PLAN_MARK = { pending: " ", active: "~", done: "x", failed: "!" };
const PLACEHOLDER_RE = /<(?:fill|preencher|task|name|risk|how|check|step|tarefa)[^>]*>/i;

/**
 * PLAN.md → { exists, template, stages: [{n, name, mode, why, tasks}], tasks: [{id, stage, status, title,
 * criteria, files, by, details, done, placeholder, line}] }. Tasks before any stage header (older plans with
 * "### M1 — …" milestones) go to a sequential stage 0.
 */
export function parsePlan(d) {
  const f = path.join(d, "PLAN.md");
  const out = { exists: isFile(f), template: false, stages: [], tasks: [], unrecognized: [] };
  if (!out.exists) return out;
  const lines = readText(f).replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, " ")).split(/\r?\n/);
  out.template = lines.some((l) => /<(task|name|risk)>/.test(l));
  let stage = null;
  let task = null;
  const stageOf = () => {
    if (!stage) {
      stage = { n: 0, name: "", mode: "sequential", why: "", tasks: [] };
      out.stages.push(stage);
    }
    return stage;
  };
  lines.forEach((line, i) => {
    const sm = line.match(STAGE_STRONG_RE) || line.match(STAGE_RE);
    if (sm) {
      stage = { n: parseInt(sm[1], 10), name: sm[2].trim(), mode: /^(parallel|paralel|em paralelo)/i.test(sm[3]) ? "parallel" : "sequential", why: "", tasks: [] };
      out.stages.push(stage);
      task = null;
      return;
    }
    if (STAGE_LIKE_RE.test(line)) out.unrecognized.push({ line: i + 1, text: line.trim() });
    if (/^#{1,3}\s/.test(line)) {
      // another section (verification strategy, risks …) ends the stage; a milestone header keeps collecting tasks
      if (!/^#{2,3}\s+(m\d+|milestone|marco)\b/i.test(line)) stage = null;
      task = null;
      return;
    }
    const tm = line.match(TASK_RE);
    if (tm && tm.groups.ind.length < 2) {
      const marks = [...tm.groups.rest.matchAll(TASK_FIELDS_RE)];
      const fields = {};
      marks.forEach((m, k) => {
        const name = { arquivos: "files", por: "by", depois: "after" }[m[1].toLowerCase()] || m[1].toLowerCase();
        const end = k + 1 < marks.length ? marks[k + 1].index : tm.groups.rest.length;
        fields[name] = tm.groups.rest.slice(m.index + m[0].length, end).trim();
      });
      const title = (marks.length ? tm.groups.rest.slice(0, marks[0].index) : tm.groups.rest).trim();
      const crit = [...(title.match(/\(([^)]*\bD\d+[^)]*)\)\s*$/)?.[1] || "").matchAll(/D\d+/g)].map((m) => m[0]);
      const st = stageOf();
      task = { id: tm.groups.id, stage: st.n, status: TASK_MARKS[tm.groups.mark.toLowerCase()], title, criteria: crit,
        files: listOf(fields.files, /\s*,\s*/), after: [...(fields.after || "").matchAll(/\b[TD]\d+(?:\.\d+)*\b/g)].map((m) => m[0]), by: (fields.by || "").trim(), details: [], done: "", placeholder: PLACEHOLDER_RE.test(title), line: i };
      st.tasks.push(task);
      out.tasks.push(task);
      return;
    }
    if (task && /^\s{2,}[-*]\s+/.test(line)) {
      const t = line.trim().replace(/^[-*]\s+/, "");
      const dm = t.match(/^(?:done|feito)\s*:\s*(.*)$/i);
      if (dm) task.done = dm[1].trim();
      else {
        task.details.push(t);
        if (PLACEHOLDER_RE.test(t)) task.placeholder = true;
      }
      return;
    }
    if (stage && !task && /^\s*>\s*/.test(line)) stage.why += (stage.why ? " " : "") + line.replace(/^\s*>\s*/, "").trim();
    if (line.trim() && !/^\s/.test(line)) task = null;
  });
  out.stages = out.stages.filter((s) => s.tasks.length || s.n > 0);
  return out;
}
