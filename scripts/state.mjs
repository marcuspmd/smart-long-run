/** Parsers for the run's state files (STATE.md, DONE.md). Accept the older Portuguese keys as well. */
import crypto from "node:crypto";
import path from "node:path";
import { isFile, readText } from "./lib.mjs";

const CRIT_RE = /^\s*-\s*\[(?<mark>[ xX!?])\]\s*(?<id>D\d+)\b(?<rest>.*)$/;
const FIELD_RE = /\s\|\s*(?:verify|verificar|attempts|tentativas)\s*:/i;
const VERIFY_RE = /\s\|\s*(?:verify|verificar)\s*:\s*/i;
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

export function parseDone(d) {
  const f = path.join(d, "DONE.md");
  const crits = [];
  if (!isFile(f)) return crits;
  const text = readText(f).replace(/<!--[\s\S]*?-->/g, ""); // ignore commented examples
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(CRIT_RE);
    if (!m) continue;
    const rest = m.groups.rest.trimEnd();
    const a = rest.match(ATTEMPTS_RE);
    const fm = FIELD_RE.exec(rest); // criterion text ends at " | verify:" — a "|" inside the text is fine
    const vm = VERIFY_RE.exec(rest);
    const verify = vm ? rest.slice(vm.index + vm[0].length).replace(ATTEMPTS_RE, "").trim() : "";
    const body = (fm ? rest.slice(0, fm.index) : rest).replace(/^[ —-]+|[ —-]+$/g, "");
    crits.push({
      id: m.groups.id,
      status: MARKS[m.groups.mark.toLowerCase()],
      attempts: a ? parseInt(a[1], 10) : 0,
      provisional: /\((provisional|provisório|provisorio)\)/i.test(rest),
      text: body,
      verify,
      command: verifyCommand(verify),
      hash: criterionHash(body, verify),
    });
  }
  return crits;
}
