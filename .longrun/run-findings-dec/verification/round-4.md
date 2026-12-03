<!-- smart-long-run · verification round 4 · by verifier · model claude-opus-5-5 · 2026-12-03T19:40:33-03:00 -->

## Veredito por critério
- D2: PASSED. `verify.mjs --verifier` deu exit 0 em `tests/verify_env.test.mjs`. `envPrefix`/`specEnv` (scripts/verify.mjs:241, 283) exportam cada `NOME=valor` como prefixo de cada comando (runCriterion :292-297).
- D3: PASSED. exit 0. Testei `emptyRun` (:251-271) direto: pytest só com skips, `# tests 0`, `# pass 0` com skips e mocha `0 passing` são marcados como vazios. Saídas mistas (`2 passed, 1 skipped`) dão null.
- D4: PASSED. exit 0. `shellPitfalls('sed "s#/gia$#/postgres#"')` dá o aviso de `$#`. `shellSyntax("echo (")` acusa a sintaxe. 127 e erro de sintaxe saem como "broken command" (:325-333).
- D5: PASSED. exit 0 (`verify_repeat`). O laço de `repeat` (:296-310) grava "N/M runs passed" no tail.
- D8: PASSED. exit 0. Conferi à parte: o `scripts/verify.mjs` do repo rodado com `--verifier` não alterou o LOG.md (diff vazio, só um PASS). Ver o achado geral sobre o engine instalado.
- D19: PASSED. exit 0 (`lint_false_weak`).
- D22: PASSED. exit 0. A remoção de `# Subtest:` e `ok N -` funciona: o nome de subteste "pytest: no tests ran" com `# pass 1` dá null. Com contagem de aprovados também dá null.
- D23: PASSED. exit 0. Reproduzi o cenário da rodada 3 (`- CLI=$(nosuch_tool_path)` + `$CLI --version`), sozinho e com a linha inválida `PORT=3000 (…)` junto. Nos dois deu `broken_in: "SPEC.md Environment"` e a saída "fix SPEC.md Environment". `envPrefixBroken` (:274-280) não olha o status e procura o prefixo `sh:` no stderr.
- D26: PASSED. exit 0. "broken" só aparece com stderr do shell externo (:322-333). `shellSyntax` usa `sh -n` (:139).
- D28: FAILED. Os cenários pedidos passam:
  - Linha inválida `PORT=3000 (the dev server)` + `nosuchcmd_zz`: "fix the command in DONE.md".
  - `X=$(echo ok)` + `nosuchcmd_zz`: culpa o DONE.md. Com `false` não marca broken.
  - `X=$(echo warn >&2; echo v)`: não culpa o Environment.
  - vitest/jest todos pulados, com ANSI, são reconhecidos.
  - `docs/how-it-works.md:80` e a spec dizem `sh -n`.

  Mas a regra "broken_in só quando o prefixo sozinho falha" quebra. `envPrefixBroken` (scripts/verify.mjs:276) roda `spawnSync("sh", ["-c", prefix+"true"])` sem `cwd: root` e sem o `env` que o comando real recebe (:297). Reprodução: Environment `- X=$(./tool.sh)`, com `tool.sh` existindo na raiz do projeto, e DONE `test "$X" = v && nosuchcmd_zz`. Rodando o verify a partir de outro cwd, o prefixo funciona no comando real (`$X` = v) e mesmo assim sai "fix SPEC.md Environment". O certo seria "fix the command in DONE.md". O inverso também acontece: um prefixo que só falha na raiz do projeto não é acusado. Correção: passar `cwd: root` e o mesmo `env` (com `LONGRUN_RUN`) para `envPrefixBroken`.

## Achados gerais
- O engine indicado (`/Users/marcusp/.claude/skills/smart-long-run/scripts/verify.mjs`, de 2 dez) é uma cópia instalada antiga e difere do `scripts/verify.mjs` do repo. Rodado com `--verifier`, ele escreveu uma entrada "verify.mjs: 10/10 passed" no LOG.md, que é justamente o que D8 corrige no repo. Os critérios passaram porque os testes importam o código do repo. Falta reinstalar ou sincronizar o skill.
- Um stderr de subprocesso que comece literalmente com `sh: ` (ex.: `X=$(echo 'sh: fake' >&2; echo v)`) faz o Environment levar a culpa. É improvável na prática e tem baixa prioridade.
- `envPrefixBroken` executa os `$(…)` do Environment uma segunda vez (só em caso de 127/sintaxe). Se tiverem efeitos colaterais, eles se repetem.
- O teste "a command that fails because of the Environment says so" em `tests/review_spec_env.test.mjs:35-39` não testa o que o nome diz: só verifica `specEnv`.
- A suíte inteira `node --test tests/*.test.mjs` passou: exit 0, 481/481.

## Veredito final
REJECTED (D28)
