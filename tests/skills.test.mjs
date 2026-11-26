/** skills.sh (companion skills: install, init, upgrade) and init.sh --companions, with a fake `skills` CLI. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { project } from "./helpers.mjs";

const CONFIG = { "smart-code-review": "review.yml", "smart-plan-review": "plan-review.yml" };

/** A fake companion skill in ~/.agents/skills/<name> whose init.sh writes its config and logs its args. */
function fakeSkill(p, name) {
  const dir = path.join(p.home, ".agents/skills", name);
  fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
  fs.writeFileSync(path.join(dir, "SKILL.md"), `---\nname: ${name}\n---\n`);
  fs.writeFileSync(path.join(dir, "scripts/init.sh"),
    `mkdir -p .ai && echo "init $*" > .ai/${CONFIG[name]} && echo "${name} init $*" >> "${p.tmp}/calls.log"\n`);
  return dir;
}

describe("skills.sh", () => {
  let p;
  let cli;
  beforeEach(() => {
    p = project();
    // fake `skills` CLI: logs every call; `add <owner>/<name>` installs a fake skill
    cli = path.join(p.tmp, "fake-skills.mjs");
    fs.writeFileSync(cli, `
      import fs from "node:fs"; import path from "node:path";
      const args = process.argv.slice(2);
      fs.appendFileSync(${JSON.stringify(path.join(p.tmp, "calls.log"))}, "cli " + args.join(" ") + "\\n");
      if (process.env.FAIL_CLI) process.exit(1);
      if (args[0] === "add") {
        const name = args[1].split("/")[1];
        const dir = path.join(process.env.HOME, ".agents/skills", name, "scripts");
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, "..", "SKILL.md"), "x");
        const cfg = name === "smart-code-review" ? "review.yml" : "plan-review.yml";
        fs.writeFileSync(path.join(dir, "init.sh"),
          'mkdir -p .ai && echo init > .ai/' + cfg + ' && echo "' + name + ' init $*" >> ${JSON.stringify(path.join(p.tmp, "calls.log"))}\\n');
      }
    `);
  });
  afterEach(() => p.cleanup());

  const run = (script, args, env = {}) => p.run(script, args, { env: { SKILLS_CLI: `${process.execPath} ${cli}`, ...env } });
  const calls = () => (fs.existsSync(path.join(p.tmp, "calls.log")) ? fs.readFileSync(path.join(p.tmp, "calls.log"), "utf8").trim().split("\n") : []);

  it("status: missing, installed, initialized", () => {
    let r = run("skills.sh", ["status", "--json"]);
    assert.equal(r.status, 0, r.stderr);
    let s = JSON.parse(r.stdout);
    assert.equal(s["smart-code-review"].installed, false);
    assert.equal(s["smart-plan-review"].installed, false);

    fakeSkill(p, "smart-code-review");
    p.write(".ai/review.yml", "x");
    s = JSON.parse(run("skills.sh", ["status", "--json"]).stdout);
    assert.equal(s["smart-code-review"].installed, true);
    assert.equal(s["smart-code-review"].initialized, true);
    assert.equal(s["smart-plan-review"].installed, false);
    assert.equal(run("skills.sh", ["missing"]).stdout.trim(), "smart-plan-review");
  });

  it("install adds only the missing ones and initializes both", () => {
    fakeSkill(p, "smart-code-review"); // installed, not initialized
    const r = run("skills.sh", ["install"]);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.deepEqual(calls(), [
      "smart-code-review init --defaults",
      "cli add marcuspmd/smart-plan-review -y",
      "smart-plan-review init --defaults",
    ]);
    assert.ok(p.exists(".ai/review.yml"));
    assert.ok(p.exists(".ai/plan-review.yml"));
  });

  it("install --global passes -g", () => {
    run("skills.sh", ["install", "--global", "smart-plan-review"]);
    assert.equal(calls()[0], "cli add marcuspmd/smart-plan-review -g -y");
  });

  it("init keeps an existing config unless --force", () => {
    fakeSkill(p, "smart-code-review");
    p.write(".ai/review.yml", "mine");
    assert.equal(run("skills.sh", ["init", "smart-code-review"]).status, 0);
    assert.equal(p.read(".ai/review.yml"), "mine");
    assert.equal(run("skills.sh", ["init", "--force", "smart-code-review"]).status, 0);
    assert.deepEqual(calls(), ["smart-code-review init --defaults --force"]);
  });

  it("init of a skill that is not installed fails", () => {
    const r = run("skills.sh", ["init", "smart-plan-review"]);
    assert.notEqual(r.status, 0);
    assert.ok(r.stdout.includes("not installed"));
  });

  it("upgrade updates smart-long-run and the installed companions", () => {
    fakeSkill(p, "smart-plan-review");
    const r = run("skills.sh", ["upgrade", "--project"]);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(calls(), ["cli update smart-long-run smart-plan-review -p -y"]);
  });

  it("a failing CLI is reported", () => {
    const r = run("skills.sh", ["upgrade"], { FAIL_CLI: "1" });
    assert.notEqual(r.status, 0);
    assert.ok(r.stderr.includes("npx skills update"));
  });

  it("rejects unknown names and actions", () => {
    assert.notEqual(run("skills.sh", ["install", "left-pad"]).status, 0);
    assert.notEqual(run("skills.sh", ["frobnicate"]).status, 0);
  });

  describe("init.sh --companions", () => {
    it("install: config written, companions installed and initialized", () => {
      const r = run("init.sh", ["--defaults", "--hooks", "review", "--companions", "install"]);
      assert.equal(r.status, 0, r.stderr);
      assert.ok(p.exists(".ai/long-run.yml"));
      assert.ok(p.exists(".ai/review.yml"));
      assert.ok(p.exists(".ai/plan-review.yml"));
      assert.ok(!r.stderr.includes("WARNING"));
    });

    it("init: only the installed ones; review hooks warn about the missing one", () => {
      fakeSkill(p, "smart-code-review");
      const r = run("init.sh", ["--defaults", "--hooks", "review", "--companions", "init"]);
      assert.equal(r.status, 0, r.stderr);
      assert.ok(p.exists(".ai/review.yml"));
      assert.ok(r.stderr.includes("review hooks need smart-plan-review"));
    });

    it("a failed install keeps the config and warns", () => {
      const r = run("init.sh", ["--defaults", "--companions", "install"], { FAIL_CLI: "1" });
      assert.equal(r.status, 0, r.stderr);
      assert.ok(p.exists(".ai/long-run.yml"));
      assert.ok(r.stderr.includes("companion skills step failed"));
    });

    it("default with --defaults is skip", () => {
      const r = run("init.sh", ["--defaults"]);
      assert.equal(r.status, 0, r.stderr);
      assert.deepEqual(calls(), []);
    });

    it("bad value", () => {
      assert.notEqual(run("init.sh", ["--defaults", "--companions", "maybe"]).status, 0);
    });
  });
});
