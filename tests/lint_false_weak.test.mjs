import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { weakCriterion } from "../scripts/verify.mjs";

const w = (c) => weakCriterion(c, ".", () => true);

describe("weakCriterion: false positives from the run-findings-dec DONE.md", () => {
  it("D1: 'run' inside a file name, and an explicit content check, are not behaviour", () => {
    const text = "content check: `docs/specs/run-findings-dec.md` existe e tem uma seção por item 1–9 com problema observado (com a origem), decisão e o que fica de fora";
    const command = 'test -s docs/specs/run-findings-dec.md && for i in 1 2 3; do grep -qE "^## $i" docs/specs/run-findings-dec.md || exit 1; done';
    assert.deepEqual(w({ text, command }), []);
    assert.deepEqual(w({ text: "docs/specs/run-findings-dec.md existe", command: "test -s docs/specs/run-findings-dec.md" }), [], "path alone");
    assert.deepEqual(w({ text: "run-a-b.md existe", command: "test -s run-a-b.md" }), [], "bare file name");
    assert.deepEqual(w({ text: "verificação de conteúdo: o guia diz que roda", command: "grep -q roda guide.md" }), []);
    assert.deepEqual(w({ text: "checagem de conteúdo: o guia diz que roda", command: "grep -q roda guide.md" }), []);
  });

  it("D5: describing `repeat:` is not claiming the command repeats; c.repeat set neither", () => {
    const text = "`| repeat: 3` roda o comando 3 vezes; passa só com 3/3; o registro e a saída dizem \"2/3 runs passed\" quando uma falha";
    assert.deepEqual(w({ text, command: "node --test tests/verify_repeat.test.mjs" }), []);
    assert.deepEqual(w({ text: "a suíte passa 3 vezes", command: "npm run e2e", repeat: 3 }), []);
    assert.deepEqual(w({ text: "repeat: 3 roda 3 vezes", command: "npm run e2e" }), []);
  });

  it("D14: a negated or described 'repetido' is not a repeat claim", () => {
    const text = "`usage.mjs --check`: um aviso cujos ids são subconjunto de um já mostrado não é repetido por inteiro; `planWarnings` ignora globs";
    assert.deepEqual(w({ text, command: "node --test tests/plan_warnings_dedupe.test.mjs" }), []);
    assert.deepEqual(w({ text: "the warning is not repeated", command: "node --test t.mjs" }), []);
  });
});

describe("weakCriterion: true positives stay WEAK", () => {
  it("a repeat the command does not do", () => {
    const r = w({ text: "e2e passes, repeated a second time", command: "npm run e2e" });
    assert.match(r[0], /runs once/);
    assert.match(w({ text: "Suíte e2e passa, repetida uma segunda vez", command: "npm run e2e" })[0], /runs once/);
    assert.deepEqual(w({ text: "e2e passes twice", command: "npm run e2e && npm run e2e" }), []);
  });
  it("a file inspection for a behaviour", () => {
    const r = w({ text: "check-e2e-baseline rejects any failure", command: "node -e \"process.exit(require('./k.json').length?1:0)\"" });
    assert.match(r[0], /inspects a file .* behaviour \("rejects"\)/);
    assert.match(w({ text: "o servidor roda e responde", command: "test -f server.js" })[0], /behaviour/);
  });
});
