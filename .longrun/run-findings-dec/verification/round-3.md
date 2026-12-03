<!-- smart-long-run · verification round 3 · by verifier · model claude-opus-5-5 · 2026-12-03T19:37:37-03:00 -->

## Verdict per criterion
- D1: PASSED. O comando sai com 0. `docs/specs/run-findings-dec.md` tem as seções `## 1` a `## 9`, e há também uma `## 10`.
- D2: PASSED. `tests/verify_env.test.mjs` sai com 0. O prefixo é montado em `scripts/verify.mjs:282` e aplicado a todo comando em `:291-296`. Na reprodução, `echo $GOOD $PORT` imprimiu "ok" e a linha inválida não entrou no ambiente (`env:["GOOD"]`).
- D3: PASSED. `tests/verify_empty.test.mjs` sai com 0. O mecanismo fica em `scripts/verify.mjs:251-271` e `:303`: o exit 0 vira 1 e o registro ganha `empty_run`. Um run com "5 passed, 2 skipped" continua sem marcação (`null`).
- D4: PASSED. `tests/verify_lint_shell.test.mjs` sai com 0. `shellSyntax` usa `sh -n` (`:139-144`), e a anotação "broken command" aparece em `:325-332` e `:457`.
- D5: PASSED. `tests/verify_repeat.test.mjs` sai com 0. O laço e o texto "x/y runs passed" estão em `:293-322`.
- D8: PASSED. `tests/verifier_log.test.mjs` sai com 0. Execuções com `--verifier` gravam `by` no registro (`:313`).
- D16: PASSED. Todos os greps saem com 0.
- D19: PASSED. `tests/lint_false_weak.test.mjs` sai com 0.
- D22: PASSED. `tests/review_empty_run.test.mjs` sai com 0. As linhas de subteste são filtradas (`:254`) e qualquer contagem de aprovados devolve `null` (`:257`). A saída real de `node --test tests/verify_empty.test.mjs`, salva por mim, não é marcada como vazia.
- D23: FAILED. O teste passa, mas a parte "falha do prefixo aponta SPEC.md Environment, não DONE.md" não vale mais em runtime:
  - Reproduzi com o Environment `- CLI=$(nosuch_tool_path)` e o comando `$CLI --version` no DONE. A saída mostra `/bin/sh: nosuch_tool_path: command not found` e depois "broken command (exit 127) — fix the command in DONE.md".
  - A causa está em `envPrefixBroken` (`scripts/verify.mjs:274-279`), que exige `r.status !== 0` ao rodar `prefix + "true"`. Uma cadeia `K=…; export K; true` sempre sai com 0, então esse ramo nunca dispara.
  - `envPrefixBroken("A=$(nosuch_q); export A; ")` devolve `false`. Na prática, a culpa só vai para o SPEC num erro de sintaxe do prefixo.
  - O teste de D23/D28 só exercita `envPrefixBroken("A=(; …")` direto. Nenhum teste cobre uma falha de runtime do prefixo chegando a `broken_in`.
  - A correção de D28 estreitou demais a regra. Uma correção possível é tratar como falha do prefixo também um erro do shell externo no stderr da execução isolada, mesmo com status 0. As linhas inválidas continuam fora, porque não entram no prefixo.
- D26: PASSED. `tests/review_broken_verifier.test.mjs` sai com 0. O shell externo é detectado com `^(?:/bin/)?(?:ba|da)?sh: ` usando o stderr da execução mantida (`:325-332`), e o `--lint` usa `sh -n`.
- D27: PASSED. Os três `! grep` saem com 0.
- D28: PASSED. `tests/review_round2.test.mjs` sai com 0 e não há "bash -n" em `docs/how-it-works.md:80` nem na spec (`:17`, `:20`), que agora dizem `sh -n`. Reproduzi os cenários da rodada 2:
  - Linha `- PORT=3000 (the dev server)` mais `nosuchcmd_zz`: o resultado diz "fix the command in DONE.md", sem `broken_in`. O `--lint` marca a linha como `ENV BROKEN`.
  - `emptyRun` marca como vazios: vitest ` Tests  3 skipped (3)`, também com ANSI; jest `Tests:       3 skipped, 3 total`, também com ANSI; pytest com ANSI em "no tests ran", em "3 skipped in" e em "collected 0 items".
  - Continuam sem marcação: "5 passed", "5 passed, 2 skipped", vitest "2 passed | 1 skipped", jest com aprovados e a saída real de `verify_empty`.

  O "só quando" é uma condição necessária e está cumprida. O efeito colateral dele está registrado em D23.

## General findings
- Suíte completa: `node --test tests/*.test.mjs` deu 478/478 pass, 0 fail.
- `verify.mjs --verifier` (motor instalado) deu 13/13 PASS.
- `emptyRun` não reconhece o reporter spec do node (`ℹ tests 0`), só o resumo TAP. Hoje não afeta, porque com `spawnSync` sem TTY o node usa TAP, mas afetaria quem passar `--test-reporter=spec`.

## Final verdict
REJECTED (D23)
