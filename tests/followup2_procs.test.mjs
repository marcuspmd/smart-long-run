/** D46: procs.mjs registers background processes; the stop hook refuses a final status while one is alive; REPORT lists it. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { build } from "../scripts/report.mjs";
import { liveProcs } from "../scripts/procs.mjs";
import { SCRIPTS, project } from "./helpers.mjs";
import { spawnSync } from "node:child_process";

let p;
beforeEach(() => { p = project(); p.writeState({ status: "PARTIAL" }); p.register("s1"); });
afterEach(() => {
  spawnSync("node", [path.join(SCRIPTS, "procs.mjs"), p.state, "stop", "--all"]);
  p.cleanup();
});
const procs = (...a) => spawnSync("node", [path.join(SCRIPTS, "procs.mjs"), p.state, ...a], { encoding: "utf8" });
const stop = () => {
  const r = p.run("stop-hook.mjs", ["--env", "claude-code"], { input: JSON.stringify({ session_id: "s1", transcript_path: "/nope.jsonl", cwd: p.root, hook_event_name: "Stop" }) });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};

describe("procs", () => {
  it("start registers and runs; list shows; stop hook refuses; stop --all releases", () => {
    const r = procs("start", "--name", "sleeper", "--", "sleep 30");
    assert.equal(r.status, 0, r.stderr);
    const pid = Number(r.stdout.trim());
    assert.ok(pid > 0);
    assert.doesNotThrow(() => process.kill(pid, 0));
    assert.equal(liveProcs(p.state).length, 1);
    assert.match(procs("list").stdout, new RegExp(`${pid}.*sleeper.*sleep 30`));
    assert.match(fs.readFileSync(path.join(p.state, "LOG.md"), "utf8"), /background process started: sleeper/);

    const out = stop();
    assert.equal(JSON.parse(out).decision, "block");
    assert.match(out, /sleeper/);
    assert.match(out, /procs\.mjs.* stop --all/);
    assert.match(build(p.state), /Background processes still running[\s\S]*sleeper \(pid \d+\)/);

    assert.match(procs("stop", "--all").stdout, /sleeper/);
    assert.equal(liveProcs(p.state).length, 0);
    assert.ok(!stop().startsWith("{"), "released after stop");
  });
});
