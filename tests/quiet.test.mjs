/** quiet.mjs: long output to a file, only the failures and the tail in the context. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { digest, run } from "../scripts/quiet.mjs";
import { project } from "./helpers.mjs";

let p;
beforeEach(() => { p = project(); });
afterEach(() => p.cleanup());

describe("quiet.mjs", () => {
  it("a passing run shows only its tail; counts of zero failures are not failures", () => {
    const text = [...Array.from({ length: 200 }, (_, i) => `ok ${i + 1} - case ${i}`), "# fail 0", "0 failed, 200 passed", "errors: 0"].join("\n");
    const d = digest(text, { tail: 3 });
    assert.equal(d.lines, 203);
    assert.deepEqual(d.shown, ["  …", "# fail 0", "0 failed, 200 passed", "errors: 0"]);
  });

  it("a failure far above the tail is shown, with a gap marker, and the extra matches are counted", () => {
    const lines = ["start", "FAIL src/a.test.ts > parses", "AssertionError: expected 2 to be 3", ...Array.from({ length: 50 }, (_, i) => `l${i}`), "Tests: 1 failed"];
    const d = digest(lines.join("\n"), { tail: 2, signals: 1 });
    assert.deepEqual(d.shown, ["  …", "FAIL src/a.test.ts > parses", "  … 1 more matching line(s) in the file", "  …", "l49", "Tests: 1 failed"]);
  });

  it("keeps the full output in the run's tmp/out and passes the exit code through", async () => {
    const r = await run("for i in 1 2 3; do echo line $i; done; echo boom >&2; exit 4", { stateDir: p.state, tail: 2 });
    assert.equal(r.code, 4);
    assert.ok(r.file.startsWith(path.join(p.state, "tmp", "out")));
    assert.equal(fs.readFileSync(r.file, "utf8"), "line 1\nline 2\nline 3\nboom\n");
    assert.deepEqual(r.shown, ["  …", "line 3", "boom"]);
  });
});
