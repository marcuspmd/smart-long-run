import assert from "node:assert/strict";
import fs from "node:fs";
import { afterEach, beforeEach, describe, it } from "node:test";
import { runCriterion, shellPitfalls, shellSyntax, weakCriterion } from "../scripts/verify.mjs";
import { project } from "./helpers.mjs";

const GIA = `TEST_DATABASE_URL="$(grep ^DATABASE_URL .env | cut -d= -f2- | sed "s#/gia$#/postgres#")" .venv/bin/pytest tests/integration/pg/x.py -q`;

describe("shellPitfalls", () => {
  it("the gia command: $# inside double quotes is WEAK", () => {
    const w = shellPitfalls(GIA);
    assert.equal(w.length, 1);
    assert.match(w[0], /expands \$# inside double quotes/);
    assert.match(w[0], /gia\$#/);
    assert.ok(weakCriterion({ id: "D1", text: "x", command: GIA }, ".", () => true).some((x) => /\$#/.test(x)));
  });
  it("single quotes, escapes, arithmetic, ${#v}, \"$@\" and \"$1\" are fine", () => {
    for (const c of [`sed 's#/x$#/y#' f`, `sed "s#/x\\$#/y#" f`, `echo "$((1+2))" "\${#v}" "$@" "$*" "$1"`, `echo $# $?`]) {
      assert.deepEqual(shellPitfalls(c), [], c);
    }
  });
  it("$# and $0-$9 mid-string are flagged ($?, $$, $! are intentional, see followup_verify_lows)", () => {
    assert.equal(shellPitfalls(`echo "n=$#;"`).length, 1);
  });
});

describe("shellSyntax", () => {
  it("dangling && is a syntax error; a good command is null", () => {
    assert.match(shellSyntax(`echo "a" &&`), /^shell syntax: /);
    assert.equal(shellSyntax(GIA), null);
  });
});

describe("runCriterion broken", () => {
  let p;
  beforeEach(() => { p = project(); p.writeState({ gate: "approved" }); });
  afterEach(() => p.cleanup());
  it("exit 127 is broken", () => {
    const r = runCriterion(p.state, { id: "D1", hash: "h", command: "nonexistent_cmd_xyz" });
    assert.equal(r.exit, 127);
    assert.match(r.broken, /127/);
  });
  it("shell syntax error is broken", () => {
    const r = runCriterion(p.state, { id: "D1", hash: "h", command: "echo (" });
    assert.match(r.broken, /syntax/);
  });
  it("a plain failure is not broken", () => {
    assert.equal(runCriterion(p.state, { id: "D1", hash: "h", command: "exit 1" }).broken, undefined);
  });
});
