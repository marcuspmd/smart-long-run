/** What the review of a real run asked for: docs/specs/run-review.md. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { sayEvent, toolEvent } from "../scripts/providers/events.mjs";
import { models, modelWarnings } from "../scripts/env.mjs";
import { shellOverrides, unseenUi } from "../scripts/verify.mjs";
import { markdown } from "../scripts/guard.mjs";
import { project } from "./helpers.mjs";

describe("feed events keep the whole text", () => {
  it("a long message keeps its line breaks in `full`; a short one has none", () => {
    const text = "first line\n" + "word ".repeat(200);
    const e = sayEvent(1, text, "think");
    assert.ok(e.detail.endsWith("…"));
    assert.equal(e.full, text.trim());
    assert.equal(sayEvent(1, "ok").full, undefined);
  });
  it("a tool call keeps every argument", () => {
    const e = toolEvent(1, "Bash", { command: "npm test", timeout: 5 });
    assert.equal(e.full, "command: npm test\ntimeout: 5");
  });
});

describe("one config, several agents", () => {
  it("another agent's aliases give way to this agent's defaults; models.<environment> wins", () => {
    const p = project();
    p.write(".ai/long-run.yml", 'models:\n  implement: "sonnet"\n  verifier: "opus"\n  antigravity:\n    verifier: "inherit"\n');
    const m = models(p.root, "antigravity");
    assert.equal(m.implement.pass, "inherit");
    assert.equal(m.verifier.pass, "inherit");
    assert.match(modelWarnings("antigravity", m)[0], /sonnet/);
    assert.equal(models(p.root, "claude-code").implement.pass, "sonnet");
  });
});

describe("evidence that depends on the shell", () => {
  it("names the .env variables the shell overrides, never their values", () => {
    const p = project();
    p.write(".env", 'ADMIN_UI_DIR=admin-ui/dist\nSECRET="abc"\nSAME=1\n');
    assert.deepEqual(shellOverrides(p.root, { ADMIN_UI_DIR: "", SECRET: "other-value", SAME: "1" }),
      ['ADMIN_UI_DIR=""', "SECRET=<set in the shell>"]);
  });
});

describe("a screen with nothing to look at", () => {
  const ui = { id: "D2", text: "form shows the name", verify: "`npx vitest`", files: ["admin-ui/src/Form.tsx"] };
  it("warns when no criterion asks for screenshots", () => {
    assert.match(unseenUi([ui]), /D2/);
    assert.equal(unseenUi([ui, { id: "D3", text: "screenshots of the form", files: [] }]), null);
    assert.equal(unseenUi([{ ...ui, files: ["src/api.py"] }]), null);
  });
});

describe("acknowledged findings", () => {
  it("groups one reason once, files that lost lines first", () => {
    const v = (id, detail) => ({ id, detail, blocking: false, acked: { reason: "coverage grew" } });
    const text = markdown({ sealed: true, sealed_at: "2026-12-02T10:00:00", gate: "approved", baseline: "git x", reseals: [], notes: [], evidence: [],
      violations: [v("protected:a", "modified (lines only added)"), v("protected:b", "modified (3 line(s) removed)")] });
    assert.equal(text.match(/coverage grew/g).length, 1);
    assert.ok(text.indexOf("protected:b") < text.indexOf("protected:a"));
  });
});
