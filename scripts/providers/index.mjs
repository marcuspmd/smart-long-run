/** Transcript providers: how each agent stores its sessions and reports tokens. */
import * as antigravity from "./antigravity.mjs";
import * as claude from "./claude.mjs";
import * as gemini from "./gemini.mjs";

export const PROVIDERS = { claude, gemini, antigravity };
export const providerOf = (session) => PROVIDERS[session?.provider] || claude; // entries written before 1.3 are Claude Code's
