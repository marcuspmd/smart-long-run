<!-- smart-long-run · verification round 2 · by verifier · model claude-opus-5-5 · 2026-12-03T19:34:09-03:00 -->

## Veredito por critério
- D1: PASSED — `docs/specs/run-findings-dec.md` tem 143 linhas e as seções `## 1` a `## 9`, mais `## 10` para R16. Abri o arquivo: cada seção traz **Observado** com a run de origem (gia, cost-tracker, essenzza, game-kaggle), **Decisão** com os requisitos que a cobrem (R2–R16) e **Fora**. O comando retornou `D1 PASS exit 0`.
- D2: PASSED — o `specEnv`/`envPrefix` (scripts/verify.mjs) entra antes de todo comando no `runCriterion`. O `envSha`/`env_sha` em guard.mjs:176 e :213 sela a seção, e o `check` gera `env-changed`, que não aceita ack (guard.mjs:418, UNACKABLE). Fiz um teste meu ponta a ponta: com `DB="$(echo postgres://h/gia | sed 's#/gia$#/postgres#')"` no SPEC, `test "$DB" = "postgres://h/postgres"` deu PASS, e o registro tem `"env":["DB"]`. O comando deu `D2 PASS`.
- D3: PASSED — o `emptyRun` (verify.mjs) cobre pytest "no tests ran" e todos skipped, vitest "No test files found", jest "No tests found" e node `# tests 0` / `# pass 0` com skips. O `runCriterion` grava `exit 1`, `exit_raw 0` e `empty_run`, e "3 passed, 2 skipped" continua PASS. O comando deu `D3 PASS`.
- D4: PASSED — `shellPitfalls` e `shellSyntax` estão em verify.mjs. Rodei `--lint` num projeto temporário: o caso do gia saiu `WEAK … expands $# inside double quotes (… sed "s#/gia$#/postgres#…)`, e `if then` saiu `D3 BROKEN shell syntax: syntax error near unexpected token 'then'`. Na execução, exit 127 apareceu como "broken command (exit 127: command not found)". O comando deu `D4 PASS`.
- D5: PASSED — o laço de `repeat` está no `runCriterion`. O teste usa um comando que falha só na 2ª execução e confirma que o contador chegou a 3, `exit≠0` e `tail` com "2/3 runs passed". O `logRun` também escreve "k/N runs passed". O comando deu `D5 PASS`.
- D6: PASSED — `sinceReopen` e `budgetLines` (verification.mjs:409–445): o ⛔ só dispara com `regular` contado desde o follow-up e mostra "since follow-up N (run total T)". O teste cobre 6 rodadas antes e 1 depois sem bloqueio, 5 depois com bloqueio, o último follow-up vencendo e as early contadas à parte. O comando deu `D6 PASS`.
- D7: PASSED — `TOOLING` agora cobre `test-results|coverage|playwright-report` e o `inState()` tira o state dir (verification.mjs:181, :232). O teste confirma `full:false` para esses caminhos e `full:true` para `src/novo.js`. O comando deu `D7 PASS`.
- D8: PASSED — com `--verifier` só há `logRun` quando algo falha (verify.mjs, main). O `verifierRuns` e o `record` incluem "verifier ran N command(s) on M criteria: x/y passed". O comando deu `D8 PASS`.
- D9: PASSED — `ackMany` (guard.mjs:496): valida todos os ids antes de gravar e escreve uma entrada só, "integrity ack: N findings". O CLI aceita vários ids e `--all-protected`, e só pega os ainda não reconhecidos. O teste chama o CLI de verdade e confere que existe uma única entrada "integrity ack" e que um id inválido não grava nada. O comando deu `D9 PASS`.
- D10: PASSED — em spawn-hook.mjs, `recentMatches` deduplica por descrição ou pelos ids dos passos dentro de 10 min, inclusive uma entrada manual com classe. `markStarted` (plan.mjs:382) marca `[~] by: subagent` e grava `.plan-starts.json`. `secondVerifier` gera o título "— second verifier for round N". O comando deu `D10 PASS`.
- D11: PASSED — em plan.mjs (start), um "context handoff skipped" com o mesmo `- why:` já presente no LOG vai só para o console. O teste confere 1 entrada para o mesmo motivo e 2 para motivos diferentes. O comando deu `D11 PASS`.
- D12: PASSED — `SKILL_DIRS` em `changedFiles` (plan.mjs:496). O teste espera só `["src/a.js"]`. O comando deu `D12 PASS`.
- D13: PASSED — report.mjs:87–94 cria a seção "⚠ Not judged by an independent round" (self-check não conta), com variante pt. `stop_reason: user` aparece como "Paused by the user" / "Pausado pelo usuário" no REPORT, em status.mjs:76 e em mcp-server.mjs:118/296. O stop-hook.mjs listado em `files:` não mudou, e o texto do critério não exige mudança nele. O comando deu `D13 PASS`.
- D14: PASSED — `warningKey` e `warned_ids` (usage.mjs:511–575): um subconjunto de ids já mostrado vai para "still open, shown before". Em waves.mjs, `isTestGlob` tira os globs de teste e vários guarda-chuvas viram uma linha ("D2, D3, D4 files: cover …"). O texto do critério descreve a feature e não exige comando repetido, então o aviso "repeat" do lint antigo é falso positivo. O comando deu `D14 PASS`.
- D15: PASSED — new-run.sh:122–146 só instala quando o Stop está ativo no escopo local ou shared e registra "hooks completed". O teste roda `install-hook.sh` e `new-run.sh` de verdade e cobre só Stop, shared, hooks completos e nenhum Stop instalado (nesse último não cria arquivo nenhum). O comando deu `D15 PASS (2.9s)`.
- D16: PASSED — o grep passou e abri o diff: state-files.md ganhou `## Environment`, `repeat:`, `stop_reason … | user` e `env-changed`; verifier.md e docs/commands.md ganharam `--all-protected`; budget-and-models.md e follow-up.md descrevem a contagem por follow-up; environments.md descreve o `new-run.sh`. O comando deu `D16 PASS`.
- D17: PASSED — `node --test tests/*.test.mjs` deu `D17 PASS exit 0 in 20.6s`. Inclui skill_size; o SKILL.md tem 14 983 bytes e não mudou.
- D18: PASSED (pelo texto) — o comando falha (`D18 FAIL exit 1`) só por `?? .agents/`, `?? .ai/` e `?? skills-lock.json`. Os mtimes vão de 19:07:55 a 19:08:11, antes do selo em `contract.lock.json` (19:09:26). Pelo `find -newer contract.lock.json`, nenhum arquivo desses diretórios mudou depois do selo. O LOG.md:386 tem entrada que cita todos eles. Nenhum arquivo que esta run alterou depois do gate está fora de scripts/, tests/, references/, docs/ e assets/templates/. O texto diz "nenhum arquivo fora do escopo … mudou sem entrada no LOG", e isso foi cumprido. Ressalva sobre a entrada: ela diz que nenhum desses arquivos é "desta sessão", mas `.ai/long-run.yml` e `.ai/long-run-memory.md` (19:08, que cita "367 tests", igual ao SPEC) parecem vir do init do próprio smart-long-run.
- D19: PASSED — em verify.mjs, `prose()` tira trechos entre crases e caminhos, `CONTENT_CHECK` dispensa o aviso de inspeção, e `c.repeat` ou `repeat:` no texto dispensa o aviso de repetição. Reproduzi no meu script: "content check: docs/specs/run-findings-dec.md … runs" dá `[]`; "repeated a second time" com um comando só continua WEAK; `node -e` com "rejects" continua WEAK. O comando deu `D19 PASS`.
- D20: PASSED — `followupRounds` em summary.mjs:51 e a linha "round k/max since follow-up N (run total T)" em status.mjs:52. Spawn de verifier não auto-inicia passo, porque a lista de classes é implement/mechanical/complex. Um verificador relançado com a mesma descrição sai com 2 entradas e "second verifier for round 1". O comando deu `D20 PASS`.
- D21: PASSED — `markPending(..., judge)` grava o escopo, e o `record` usa `pend.judge` (verification.mjs:607). O teste cobre os três casos: early sem `missing`, regular ainda INCOMPLETE e o fallback. O comando deu `D21 PASS`.
- D22: PASSED — reproduzi o cenário do review: rodei `node --test tests/verify_empty.test.mjs`, que tem "no tests ran" nos nomes de subteste, e `emptyRun` devolveu `null`. Jest com "No tests found" seguido de "Tests: 5 passed" também deu `null`. As linhas de resumo reais continuam detectadas. O comando deu `D22 PASS`.
- D23: PASSED — reproduzi com `- PORT=3000 (the dev server)`: `singleShellWord` dá `false`, a linha não é executada e `--lint` mostra `ENV BROKEN SPEC.md Environment line "PORT=3000 (the dev server)": not a single shell word` com exit 1. O `--lint` roda `shellSyntax(prefix + c.command)` e `shellPitfalls(prefix)`, e um `$#` no Environment sai `ENV WEAK`. Uma falha de prefixo leva `broken_in: "SPEC.md Environment"`. Há um efeito colateral, listado nos achados. O comando deu `D23 PASS`.
- D24: PASSED — em state.mjs:139 o hash só inclui ` | repeat: N` quando o critério tem repeat. O teste confirma que tirar ou baixar o repeat gera `criterion_changed:D3` e que critério sem repeat mantém o hash antigo. O comando deu `D24 PASS`.
- D25: PASSED — `markStarted` devolve `[]` com o post_plan pendente e o plano todo pendente, e chama `syncState`. As classes são implement/mechanical/complex. `secondVerifier` ignora a entrada manual que é a própria duplicata. `spawnEntries` deixa "spawn refused" de fora. O comando deu `D25 PASS`.
- D26: PASSED — o `outer` só considera stderr do shell externo (`/bin/sh:`) e `errText` vem da execução mantida. Reproduzi: `nosuchcmd_zz` deu `broken`, e `bash -c "exit 127"` deu `not_runnable (exit 127)`. `shellSyntax` usa `sh -n`. Com `--verifier`, o LOG continua recebendo as falhas. O comando deu `D26 PASS`.
- D27: PASSED — abri os textos. follow-up.md:24 e budget-and-models.md:108 dizem "(the report does not)". state-files.md diz "A run that fails is still a FAIL … annotated 'broken command'". budget-and-models.md descreve o auto-start (classes, só ids da descrição, post_plan, syncState) como o código faz. O comando deu `D27 PASS`.

## Pedido × resultado
- Itens 1–9 de REQUEST.md, frase a frase:
  - Item 1: env por run (R2), run vazia (R3) e erro de shell (R4) foram feitos. O "dry-run dos comandos antes do selo" virou checagem estática (`sh -n` e padrão de `$#`), e isso está declarado em "Fora" na spec, item 1. O caso real do gia é pego.
  - Item 2: R5 e D6 cobrem.
  - Item 3: os hooks completos vêm do `new-run.sh` automático (R6) e as lacunas aparecem no REPORT (R7). A spec declara fora: "oferecer correção no gate", bloquear o fechamento e provar código feito antes do attach.
  - Item 4: as quatro partes foram cobertas (R8 a–d).
  - Item 5: R9.
  - Item 6: R10. O "draft preencher how/check" está justificado nas Assumptions.
  - Item 7: R11.
  - Item 8: `repeat` (R12) e `stop_reason: user` (R13) foram feitos. Processo em background está fora de escopo, como diz o SPEC.
  - Item 9: delta (R14), segundo verificador logado e escopo congelado (D21).
  - O "rodar pelo próprio smart-long-run" está documentado no LOG.
- R1–R16 têm critério: R1→D1; R2→D2, D23; R3→D3, D22; R4→D4, D23, D26; R5→D6, D20; R6→D15; R7→D13; R8→D8–D11; R9→D10, D25; R10→D14; R11→D12; R12→D5, D24; R13→D13; R14→D7, D10, D21; R15→D16, D17, D27; R16→D19. Nenhum requisito ficou sem critério.
- Testes: nenhum teste rastreado no git foi alterado (`git diff` não toca tests/). Nos três testes novos que tiveram asserções trocadas durante a run, cada troca serve a um requisito e não só faz o trabalho passar:
  - verify_empty: "# tests 0" já não vence "# pass 3", o que é exatamente o D22.
  - verify_repeat: passou de "repeat fora do hash" para `notEqual(b.hash, a.hash)`, o que é o D24.
  - spawn_hook_more: o arquivo atual cobre D10 (a), (b) e (c) sem afrouxar nada.
- Fora de escopo respeitado:
  - Nenhum arquivo da cópia instalada (`~/.claude/skills/smart-long-run`, `~/.agents/skills/smart-long-run`) é mais novo que REQUEST.md.
  - Não houve bump de versão nem release.
  - Não há rastreio de processos.
  - O protocolo do verificador não mudou.

## Achados gerais
- [medium] A atribuição de `broken_in` é forte demais: verify.mjs só olha `specEnvProblems(d).length || shellSyntax(prefix)`. Reproduzi com uma linha `PORT=3000 (the dev server)`, que nem é executada, e um comando `nosuchcmd_zz` com erro no DONE.md: a saída foi "broken command (exit 127) — **fix SPEC.md Environment**". Isso manda o agente corrigir o arquivo errado. O teste "a command that fails because of the Environment says so" de tests/review_spec_env.test.mjs não testa essa parte (o próprio comentário diz que é "impossible").
- [medium] O R3 fala de "todos pulados" também para vitest e jest, mas `emptyRun` não pega esses dois. `" Tests  3 skipped (3)"` (vitest) e `"Tests: 3 skipped, 3 total"` (jest) devolvem `null`. A saída do pytest com cores ANSI também escapa, porque a regex é ancorada. O D3 só nomeia o caso "todos skipped" para pytest e node, então isso não reprova o D3.
- [low] O texto diz `bash -n`, mas o código usa `sh -n` desde o D26. Isso está em docs/how-it-works.md:80 ("`bash -n` ok = else BROKEN") e em docs/specs/run-findings-dec.md (item 1, Decisão e Fora). Já references/state-files.md diz corretamente `sh -n`.
- [low] O `shellSyntax` não pegou `X="$(if)"` no Environment: o `sh -n` do macOS não analisa o conteúdo de `$(…)`. O BROKEN de prefixo depende do shell.
- [low] A entrada do LOG.md:386 atribui `.ai/` inteiro a "nenhum comando desta sessão". Pelo conteúdo e pelo horário, `.ai/long-run.yml` e `.ai/long-run-memory.md` vêm provavelmente do init do próprio smart-long-run. Foi antes do selo, então não afeta o D18, mas a explicação não está exata.
- [low] Vale também anotar os itens já registrados em "Out-of-scope ideas" do SPEC, que confirmei no código:
  - `repeat` dá o timeout inteiro a cada execução.
  - `sinceReopen` tem precisão de minuto.
  - `--all-protected` chama `check()` duas vezes.

## Veredito final
APPROVED
