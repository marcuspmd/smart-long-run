/** new-run.sh completes the companion hooks when the stop hook is already installed (project scope); with no stop hook it installs nothing (D15). */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { project } from "./helpers.mjs";

let p;
beforeEach(() => { p = project(); });
afterEach(() => p.cleanup());

const settings = (rel) => path.join(p.root, rel);
const events = (rel) => Object.keys(JSON.parse(fs.readFileSync(settings(rel), "utf8")).hooks || {}).sort();

/** Install everything, then keep only the Stop entry: what an older version left behind. */
function onlyStop(rel, flags = []) {
  assert.equal(p.run("install-hook.sh", ["--env", "claude-code", ...flags]).status, 0);
  const f = settings(rel);
  const j = JSON.parse(fs.readFileSync(f, "utf8"));
  j.hooks = { Stop: j.hooks.Stop };
  fs.writeFileSync(f, JSON.stringify(j, null, 2));
  assert.deepEqual(events(rel), ["Stop"]);
}

describe("new-run.sh completes hooks", () => {
  it("project scope: only Stop installed -> the missing hooks are added and logged", () => {
    onlyStop(".claude/settings.local.json");
    const r = p.run("new-run.sh", ["a"], { env: { LONGRUN_ENV: "claude-code" } });
    assert.equal(r.status, 0, r.stderr);
    const ev = events(".claude/settings.local.json");
    for (const e of ["Stop", "UserPromptSubmit", "SessionStart", "PreToolUse", "PostToolUse"]) assert.ok(ev.includes(e), `${e} in ${ev}`);
    assert.match(r.stdout, /\[new-run\] hooks completed: /);
    assert.match(fs.readFileSync(path.join(p.state, "a/LOG.md"), "utf8"), /— hooks completed: /);
    assert.ok(!fs.existsSync(settings(".claude/settings.json")));
  });

  it("shared scope: completes .claude/settings.json, not the local file", () => {
    onlyStop(".claude/settings.json", ["--shared"]);
    const r = p.run("new-run.sh", ["a"], { env: { LONGRUN_ENV: "claude-code" } });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(events(".claude/settings.json").includes("SessionStart"));
    assert.ok(!fs.existsSync(settings(".claude/settings.local.json")));
  });

  it("complete hooks: nothing is logged", () => {
    assert.equal(p.run("install-hook.sh", ["--env", "claude-code"]).status, 0);
    const r = p.run("new-run.sh", ["a"], { env: { LONGRUN_ENV: "claude-code" } });
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stdout, /hooks completed/);
    assert.doesNotMatch(fs.readFileSync(path.join(p.state, "a/LOG.md"), "utf8"), /hooks completed/);
  });

  it("no stop hook: nothing is installed", () => {
    const r = p.run("new-run.sh", ["a"], { env: { LONGRUN_ENV: "claude-code" } });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(!fs.existsSync(settings(".claude/settings.local.json")));
    assert.ok(!fs.existsSync(settings(".claude/settings.json")));
    assert.ok(!fs.existsSync(path.join(p.home, ".claude/settings.json")));
  });
});
