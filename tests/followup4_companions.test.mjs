/** D64: the companion review skills are gone — no --hooks / --companions in init.sh, no skills.sh, hooks stay empty. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import * as config from "../scripts/config_get.mjs";
import { project } from "./helpers.mjs";

let p; let home;
beforeEach(() => { p = project(); home = fs.mkdtempSync(path.join(os.tmpdir(), "lr-home-")); });
afterEach(() => { p.cleanup(); fs.rmSync(home, { recursive: true, force: true }); });
const init = (args) => p.run("init.sh", args, { env: { HOME: home } });

describe("companion skills removed (D64)", () => {
  it("scripts/skills.sh no longer exists", () => {
    assert.ok(!fs.existsSync(path.join(import.meta.dirname, "..", "scripts", "skills.sh")));
  });
  it("--hooks review is an unknown option", () => {
    const r = init(["--defaults", "--hooks", "review"]);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /unknown option: --hooks/);
    assert.ok(!p.exists(".ai/long-run.yml"));
  });
  it("--companions install is an unknown option", () => {
    const r = init(["--defaults", "--companions", "install"]);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /unknown option: --companions/);
  });
  it("init --defaults writes empty hooks", () => {
    const r = init(["--defaults"]);
    assert.equal(r.status, 0, r.stderr);
    const text = p.read(".ai/long-run.yml");
    assert.ok(!text.includes("{{"));
    for (const k of ["post_grill_me", "post_plan", "post_verification"]) assert.equal(config.get(`hooks.${k}`, p.root), null, k);
    assert.doesNotMatch(text, /smart-(code|plan)-review/);
  });
});
