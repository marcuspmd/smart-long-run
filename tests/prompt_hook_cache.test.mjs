/** UserPromptSubmit: /model, /effort or /fast during a run IN_PROGRESS rebuilds the prompt cache — said once. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { decide, settingChanges } from "../scripts/prompt-hook.mjs";
import { T0, at, minutes, project } from "./helpers.mjs";

let p;
beforeEach(() => { p = project(); });
afterEach(() => p.cleanup());

const line = (d, content) => ({ type: "user", timestamp: d.toISOString(), message: { role: "user", content } });
const stdout = (d, text) => line(d, `<local-command-stdout>${text}</local-command-stdout>`);
const cmd = (d, name) => line(d, `<command-name>/${name}</command-name>\n            <command-message>${name}</command-message>\n            <command-args></command-args>`);
const req = (d, id) => ({ type: "assistant", timestamp: d.toISOString(), message: { id, model: "claude-opus-5-5", role: "assistant",
  content: [{ type: "text", text: "x" }], usage: { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 1000, cache_read_input_tokens: 169_000 } } });

function setup(entries) {
  const d = p.addRun("billing", { status: "IN_PROGRESS" });
  p.registerIn(d, "s1");
  const f = p.writeTranscript("s1", entries);
  return { d, ask: () => decide({ session_id: "s1", transcript_path: f, cwd: p.root, prompt: "continua" }, {}, "claude-code") };
}

describe("settingChanges", () => {
  it("reads /model, /effort and /fast from the transcript, after a time", () => {
    const f = p.writeTranscript("s0", [
      cmd(at(minutes(-5)), "model"), stdout(at(minutes(-5)), "Set model to `Sonnet 5.5` and saved as your default for new sessions"),
      cmd(at(minutes(2)), "model"), stdout(at(minutes(2)), "Set model to `Sonnet 5.5` for this session only"),
      cmd(at(minutes(3)), "effort"), stdout(at(minutes(3)), "Set effort level to high (saved as your default for new sessions): Comprehensive"),
      cmd(at(minutes(4)), "fast"),
    ]);
    const ch = settingChanges(f, T0.getTime());
    assert.deepEqual(ch.map((c) => [c.kind, c.value]), [["model", "Sonnet 5.5"], ["effort", "high"], ["fast", "toggled"]]);
  });
});

describe("prompt hook — cache", () => {
  it("a model switch during a run IN_PROGRESS adds a note once, with the context size", () => {
    const { ask } = setup([req(at(minutes(1)), "a"), cmd(at(minutes(2)), "model"), stdout(at(minutes(2)), "Set model to `Sonnet 5.5` for this session only")]);
    const ctx = ask();
    assert.match(ctx, /run "billing".*model → Sonnet 5\.5/);
    assert.match(ctx, /~170k tokens/);
    assert.match(ctx, /references\/token-economy\.md/);
    assert.equal(ask(), null, "said once");
  });

  it("no change, or a change before the run started, adds nothing", () => {
    const { ask } = setup([cmd(at(minutes(-3)), "model"), stdout(at(minutes(-3)), "Set model to `Sonnet 5.5`"), req(at(minutes(1)), "a")]);
    assert.equal(ask(), null);
  });

  it("a run that ended is not about the cache (the follow-up note is unchanged)", () => {
    const d = p.addRun("done-run", { status: "DONE", done: "- [x] D1 (R1) — a | verify: true | attempts: 0\n" });
    p.registerIn(d, "s1");
    const f = p.writeTranscript("s1", [cmd(at(minutes(2)), "model"), stdout(at(minutes(2)), "Set model to `Sonnet 5.5`")]);
    const ctx = decide({ session_id: "s1", transcript_path: f, cwd: p.root, prompt: "x" }, {}, "claude-code");
    assert.doesNotMatch(ctx, /cache/);
  });
});
