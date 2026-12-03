# Plano — run-findings-dec

<!-- Gerado por plan.mjs draft a partir do DONE.md (after: / files:). Renomeie as etapas, detalhe cada passo (como / verificação) e divida passos grandes (T2.1, T2.2 …). Marcas: [ ] pendente · [~] em andamento · [x] feito · [!] falhou — use plan.mjs start / done. -->

## Estratégia de verificação
Teste primeiro: cada critério tem seu arquivo novo em tests/ (node:test, padrão de tests/helpers.mjs). O subagente escreve o teste, vê falhar, implementa, roda o arquivo e depois a suíte inteira (`node --test tests/*.test.mjs`) via quiet.mjs. Nada de mudar teste existente sem registrar.

## Etapa 1 — D1 + D2 + D6 + D10 · paralelo
> Paralelo: D1, D2, D6, D10 não dependem entre si e tocam arquivos diferentes (não espera nada) — um subagente por passo, todos no mesmo turno.
- [x] T1.1 content check: `docs/specs/run-findings-dec.md` existe e tem uma seção por item 1–9 com problema observado (c… (D1) | files: docs/specs/run-findings-dec.md | by: subagent
  - contexto: REQUEST.md/SPEC.md desta run (.longrun/run-findings-dec/), docs/specs/run-review.md e main-context.md (formato das specs do repo).
  - como: Criar docs/specs/run-findings-dec.md em português: título, contexto (runs 28/11–03/12 analisadas: gia, cost-tracker, essenzza, game-kaggle, avizo), depois `## 1 — …` a `## 9 — …` (o número logo após `## `), cada um com Observado (run de origem + número), Decisão (o que muda e em qual script), Fora (o que não muda), e uma seção final `## 10 — falsos WEAK do lint` (achado nesta run). Sem código.
  - verificação: `test -s docs/specs/run-findings-dec.md && for i in 1 2 3 4 5 6 7 8 9; do grep -qE "^## (Item )?$i[ .—-]" docs/specs/run-findings-dec.md || exit 1; done` exits 0
  - done: 2026-12-03 19:11 — docs/specs/run-findings-dec.md: contexto + seções 1–10 (Observado/Decisão/Fora) mapeadas para R2–R16 · files: docs/specs/run-findings-dec.md
- [x] T1.2 `NOME=valor` na seção `## Environment` do SPEC.md chega a todo comando do verify.mjs (valor com `$(…)` e aspa… (D2) | files: scripts/verify.mjs, scripts/guard.mjs, tests/verify_env.test.mjs | by: subagent
  - contexto: scripts/verify.mjs (runCriterion: spawnSync shell com env LONGRUN_RUN; shellOverrides), scripts/guard.mjs (seal() grava contract.lock.json com criteria/hash e requestSha; check()/projectFindings() geram findings {id, kind, detail}; UNACKABLE), scripts/lib.mjs, tests/guard.test.mjs e tests/helpers.mjs (como montam um run temporário).
  - como: verify.mjs: export `specEnv(d)` lê a seção `## Environment` do SPEC.md (ou `## Ambiente`), pega linhas `NOME=valor` (aceita `- ` na frente e o par inteiro entre crases; ignora comentários HTML e o resto) e devolve [[nome, valor-como-escrito]]. runCriterion prefixa o comando com `NOME=valor; export NOME; ` para cada par (o valor é shell como escrito, para `$(…)` funcionar; o .env do projeto não é lido). Registro ganha `env: [nomes]` (nunca os valores). guard.mjs: seal grava `env_sha` (sha das linhas do specEnv); check gera achado `env-changed` (kind contract, não ackável) quando difere; lock antigo sem env_sha não gera achado. Teste: run temp com SPEC `## Environment` `- FOO=bar` e `` - `BAZ="$(echo q)x"` ``; critério `test "$FOO$BAZ" = barqx` passa; selar, mudar FOO, check mostra env-changed.
  - verificação: `node --test tests/verify_env.test.mjs` exits 0
  - done: 2026-12-03 19:12 — specEnv(d) lê NOME=valor de SPEC ## Environment/Ambiente; runCriterion prefixa export; registro com env:[nomes]; guard seal grava env_sha e check acusa env-changed (não ackável) · files: scripts/guard.mjs, scripts/verify.mjs, tests/verify_env.test.mjs
- [x] T1.3 após "follow-up N — reopened" no LOG, `budgetLines` conta só as rodadas regulares posteriores contra max_roun… (D6) | files: scripts/verification.mjs, tests/round_limit_followup.test.mjs | by: subagent
  - contexto: scripts/verification.mjs: readRounds (r.at ISO), budgetLines(d, rec, failed), applyToState; scripts/log.mjs/parseLog (títulos `## YYYY-MM-DD HH:MM — título`); tests/verification.test.mjs (como cria rodadas).
  - como: Função `sinceReopen(d)` (ler LOG.md com regex de título; não há parseLog exportado): data/hora da última entrada do LOG cujo título casa /^follow-up \d+ — (reopened|opened|reaberto)/i (mesmo padrão já usado nas runs reais: 'follow-up 3 — reopened: …'). budgetLines: `regular` = rodadas regulares com `at` > essa data (sem follow-up: todas); linha vira `limit: regular round n/max since follow-up K (run total T)` quando houver follow-up; o BLOCKED usa n. STATE.verification_round continua o total. Teste: 6 rodadas antes do follow-up, 1 depois, max 5 → sem ⛔ e texto com 1/5 e total 7; sem follow-up e 5/5 rejeitada → ⛔.
  - verificação: `node --test tests/round_limit_followup.test.mjs` exits 0
  - done: 2026-12-03 19:12 — sinceReopen(d) acha o último 'follow-up N — reopened' no LOG; budgetLines conta rodadas regulares desde ele (linha mostra total da run), ⛔ só nessa contagem; early corrigido na revisão · files: scripts/verification.mjs, tests/round_limit_followup.test.mjs
- [x] T1.4 spawn hook: (a) não registra spawn quando um registro dos últimos minutos já cita os mesmos passos (inclusive… (D10) | files: scripts/spawn-hook.mjs, scripts/plan.mjs, tests/spawn_hook_more.test.mjs | by: subagent
  - contexto: scripts/spawn-hook.mjs (decide, judge, recent, stepIds, classOf), scripts/plan.mjs (parsePlan, editTask/setMark, starts() que grava .plan-starts.json, appendLog), scripts/verify.mjs openRound(d) (pending.json), tests/spawn_hook.test.mjs (como monta payload e run).
  - como: (a) recent(): olhar as últimas 8 entradas com título `spawn` dos últimos 10 min; duplicata se a descrição coincide OU se os ids de passo (stepIds) do novo spawn estão todos num registro recente — então não registra. (b) após registrar, para cada id citado que está `[ ]` no PLAN.md: marcar `[~]` com by: subagent e gravar o início em .plan-starts.json (em plan.mjs adicionar só um `export function markStarted(d, ids, by)` que usa editTask/setMark/starts existentes — nenhuma outra mudança em plan.mjs) e incluir 'started: T2.1' no corpo da entrada; nunca falhar o spawn por isso (try/catch). (c) classe verifier e openRound(d) não nulo e um spawn verifier já registrado depois de pending.started → título ganha ' — second verifier for round N'. Testes para a, b, c e para o caso em que nada muda (passo já ativo).
  - verificação: `node --test tests/spawn_hook_more.test.mjs` exits 0
  - done: 2026-12-03 19:13 — spawn-hook: dedupe por descrição ou ids em 10 min; markStarted (plan.mjs) inicia passos pendentes citados só na descrição; '— second verifier for round N' com rodada aberta · files: scripts/plan.mjs, scripts/spawn-hook.mjs, tests/spawn_hook_more.test.mjs

## Etapa 2 — D11 + D13 + D14 + D15 · paralelo
> Paralelo: D11, D13, D14, D15 não dependem entre si e tocam arquivos diferentes (não espera nada) — um subagente por passo, todos no mesmo turno.
- [x] T2.1 "context handoff skipped" com o mesmo motivo é registrado uma vez por run; repetições só aparecem no console (D11) | files: scripts/plan.mjs, tests/handoff_once.test.mjs | by: subagent
  - contexto: scripts/plan.mjs linhas ~945–1005 (start: overHandoff, skipped, appendLog 'context handoff skipped'); parseLog em scripts/log.mjs.
  - como: Antes de appendLog do skipped: se o LOG já tem uma entrada 'context handoff skipped' com o mesmo '- why: <motivo>' no corpo, não registra; imprime no console '[plan] context handoff skipped again (same reason, not logged)'. Teste: dois starts seguidos com --by main --deviation 'x' acima do handoff (simular overHandoff via env/config já usada nos testes de context.test.mjs) → 1 entrada; motivo diferente → 2.
  - verificação: `node --test tests/handoff_once.test.mjs` exits 0
  - done: 2026-12-03 19:15 — plan start: 'context handoff skipped' com o mesmo '- why:' já no LOG não é registrado de novo (só console) · files: scripts/plan.mjs, tests/handoff_once.test.mjs
- [x] T2.2 REPORT lista sob um aviso os critérios que nenhuma rodada independente julgou; `stop_reason: user` aparece co… (D13) | files: scripts/report.mjs, scripts/status.mjs, scripts/mcp-server.mjs, scripts/stop-hook.mjs, tests/report_unjudged_user_pause.test.mjs | by: subagent
  - contexto: scripts/report.mjs (seções; 'Paused' usa st.stop_reason), scripts/status.mjs l.73, scripts/mcp-server.mjs l.118/296, scripts/stop-hook.mjs (PAUSED), scripts/verification.mjs readRounds/latest verdicts; tests/report_and_log.test.mjs e mcp_server.test.mjs.
  - como: report.mjs: seção '⚠ Not judged by an independent round' (pt: '⚠ Sem julgamento de rodada independente') listando critérios do DONE.md sem verdict em nenhuma rodada de rounds.jsonl, só quando existe ao menos uma rodada OU algum [x]. stop_reason: user → REPORT 'Paused by the user' (pt 'Pausado pelo usuário') em vez de 'Limit reached'; status.mjs e mcp-server 'paused by the user — resume when they say so' em vez de 'resume with a new budget'. Testes cobrindo as três saídas e o caso sem critérios não julgados.
  - verificação: `node --test tests/report_unjudged_user_pause.test.mjs` exits 0
  - done: 2026-12-03 19:13 — report: seção critérios sem julgamento de rodada independente (self-check não conta); stop_reason user → 'Paused by the user' em REPORT/status/MCP; idioma pelo config language · files: scripts/mcp-server.mjs, scripts/report.mjs, scripts/status.mjs, tests/report_unjudged_user_pause.test.mjs
- [x] T2.3 `usage.mjs --check`: um aviso cujos ids são subconjunto de um já mostrado não é repetido por inteiro; `planWa… (D14) | files: scripts/usage.mjs, scripts/waves.mjs, tests/plan_warnings_dedupe.test.mjs | by: subagent
  - contexto: scripts/usage.mjs ~530–560 (meta.warned, again/fresh), scripts/waves.mjs planWarnings (vague ids; umbrella 'covers N other criteria'; cover()), tests/plan.test.mjs/waves.test.mjs.
  - como: usage.mjs: chave de dedupe = texto com listas de ids (T\d+(\.\d+)*, D\d+ separados por vírgula) trocadas por '<ids>'; guardar em meta.warned_ids[chave] os ids já mostrados; aviso é fresh só se a chave é nova ou traz id que ainda não foi mostrado. waves.mjs: no cálculo de guarda-chuva ignorar globs de teste (tests?/**, **/__tests__/**, *.test.*, *.spec.*, test_*.py) dos dois lados; quando ≥2 critérios forem guarda-chuva, uma linha só: 'D2, D3, D4 files: cover N other criteria each — …'. Testes.
  - verificação: `node --test tests/plan_warnings_dedupe.test.mjs` exits 0
  - done: 2026-12-03 19:13 — usage: warningKey troca listas de ids por <ids>, meta.warned_ids; subconjunto vai para 'still open'; waves: isTestGlob fora do cálculo de guarda-chuva e vários guarda-chuvas numa linha · files: scripts/usage.mjs, scripts/waves.mjs, tests/plan_warnings_dedupe.test.mjs
- [x] T2.4 com só o Stop hook instalado (escopo do projeto), `new-run.sh` instala os hooks que faltam e registra no LOG;… (D15) | files: scripts/new-run.sh, tests/hooks_reinstall.test.mjs | by: subagent
  - contexto: scripts/new-run.sh, scripts/install-hook.sh (--print, alvo .claude/settings.local.json), scripts/env.mjs missingHooks(root, env) / stopHookInstalled; tests/init_and_env.test.mjs (como roda new-run.sh num tmp com LONGRUN_ENV).
  - como: new-run.sh, depois de criar a run: `node env.mjs`… usar um pequeno `node -e` importando missingHooks/resolveEnvironment; se stop hook instalado e lista não vazia → `bash install-hook.sh --env <env>` no mesmo escopo (detectar: se o Stop está em .claude/settings.json usa --shared, senão projeto; escopo user não mexe) e anexar no LOG 'hooks completed: <lista>'. Sem stop hook: nada. Teste: tmp project com settings.local.json só com o Stop do smart-long-run → após new-run.sh tem UserPromptSubmit e SessionStart e LOG com 'hooks completed'; tmp sem hooks → settings não criado.
  - verificação: `node --test tests/hooks_reinstall.test.mjs` exits 0
  - done: 2026-12-03 19:14 — new-run.sh completa hooks faltantes (install-hook no mesmo escopo, --shared se Stop em settings.json; nada se só user/sem Stop) e loga 'hooks completed' · files: scripts/new-run.sh, tests/hooks_reinstall.test.mjs

## Etapa 3 — D3 + D7 + D9 + D12 · paralelo
> Paralelo: D3, D7, D9, D12 não dependem entre si e tocam arquivos diferentes (depois de D2, D6, D11) — um subagente por passo, todos no mesmo turno.
- [x] T3.1 comando que sai 0 sem executar teste (pytest "no tests ran" / todos skipped, vitest "No test files found", je… (D3) | files: scripts/verify.mjs, tests/verify_empty.test.mjs | by: subagent
  - contexto: scripts/verify.mjs runCriterion (record exit/tail) e verify(); já com specEnv de T1.2.
  - como: Export `emptyRun(output)` → motivo ou null: pytest 'no tests ran' ou linha final só com 'N skipped' sem passed; vitest 'No test files found'; jest 'No tests found'; node --test '# tests 0' ou '# pass 0' com '# skipped N>0'; mocha '0 passing'. Em runCriterion, se exit 0 e emptyRun → exit 1 no registro com `empty_run: <motivo>` (exit_raw: 0) e o motivo na saída/LOG ('no test ran: …'). Saída com '3 passed, 2 skipped' segue PASS. Testes de unidade para cada runner + um integrado com comando `echo '1 skipped in 0.1s'`.
  - verificação: `node --test tests/verify_empty.test.mjs` exits 0
  - done: 2026-12-03 19:14 — emptyRun(output) reconhece pytest/vitest/jest/mocha/node --test sem testes; runCriterion grava exit 1, exit_raw 0, empty_run; LOG/CLI 'no test ran: …' · files: scripts/verify.mjs, tests/verify_empty.test.mjs
- [x] T3.2 arquivos alterados sob o state dir, `.agents/skills/` `.claude/skills/` `.codex/skills/` `.gemini/skills/`, `… (D7) | files: scripts/verification.mjs, tests/verification_delta.test.mjs | by: subagent
  - contexto: scripts/verification.mjs scope() / changedSince (~l.175–232): `orphans` tornam a rodada full.
  - como: Filtrar dos órfãos (e de `changed`) caminhos que começam pelo state dir relativo, `.agents/skills/`, `.claude/skills/`, `.codex/skills/`, `.gemini/skills/`, `test-results/`, `coverage/`, `playwright-report/`, e `.longrun/`. Teste: run com rodada anterior APPROVED, mudar só test-results/x.html e .agents/skills/a.md → scope não full e judge vazio; mudar src/novo.js fora de files: → full.
  - verificação: `node --test tests/verification_delta.test.mjs` exits 0
  - done: 2026-12-03 19:14 — scope(): test-results/ coverage/ playwright-report/ no TOOLING e inState(d) tira o state dir de changed/orphans · files: scripts/verification.mjs, tests/verification_delta.test.mjs
- [x] T3.3 `guard.mjs ack <dir> <id1> <id2> …` e `guard.mjs ack <dir> --all-protected` reconhecem vários achados com UMA… (D9) | files: scripts/guard.mjs, tests/guard_ack_batch.test.mjs | by: subagent
  - contexto: scripts/guard.mjs ack(d,id,reason) e main() (`const id = action === 'ack' ? pos.pop()`), check(); tests/guard.test.mjs.
  - como: ack aceita lista: CLI `ack [dir] <id…> --reason` (positionals que não são diretório existente viram ids) e `--all-protected` (todos achados atuais ackáveis com id começando por 'protected:'). Nova função `ackMany(d, ids, reason)`: valida todos antes (um inválido → nada gravado, erro), grava todos no lock e UMA entrada 'integrity ack: N findings' com corpo `Reason: …` + `- id` por linha. ack() de um id segue igual. report.mjs já agrupa acks — conferir que lê o novo título (ajustar regex ^integrity ack se preciso, sem mexer em report.mjs se já casa). Testes.
  - verificação: `node --test tests/guard_ack_batch.test.mjs` exits 0
  - done: 2026-12-03 19:15 — guard: ackMany (valida tudo antes, uma entrada 'integrity ack: N findings'); CLI ack com vários ids e --all-protected (só os ainda não reconhecidos) · files: scripts/guard.mjs, tests/guard_ack_batch.test.mjs
- [x] T3.4 `changedFiles` (e assim REPORT / `plan.mjs report`) exclui `.agents/skills/`, `.claude/skills/`, `.codex/skil… (D12) | files: scripts/plan.mjs, tests/changed_files_skills.test.mjs | by: subagent
  - contexto: scripts/plan.mjs changedFiles(d) ~l.423–480 (stateRel já excluído mais abaixo).
  - como: Excluir do resultado paths começando por .agents/skills/, .claude/skills/, .codex/skills/, .gemini/skills/ (além do state dir). Teste com repo git tmp: alterar .agents/skills/x/SKILL.md e src/a.js → só src/a.js.
  - verificação: `node --test tests/changed_files_skills.test.mjs` exits 0
  - done: 2026-12-03 19:15 — changedFiles exclui .agents/.claude/.codex/.gemini skills/ (git); walkChanged já ignorava · files: scripts/plan.mjs, tests/changed_files_skills.test.mjs

## Etapa 4 — D4 → D5 · sequencial
> Sequencial: um de cada vez: D4 → D5 (dependem um do outro, compartilham arquivos, não declaram files: ou passam do limite de paralelos); depois de D3.
- [x] T4.1 `verify.mjs --lint` marca BROKEN um comando com erro de sintaxe (`bash -n`) e WEAK um `$#` (e os outros parâm… (D4) | files: scripts/verify.mjs, scripts/state.mjs, tests/verify_lint_shell.test.mjs | by: subagent
  - contexto: scripts/verify.mjs (weakCriterion, main --lint, runCriterion), scripts/state.mjs verifyLint.
  - como: --lint: para cada comando, `bash -n -c <cmd>` (spawnSync) → BROKEN 'shell syntax: <stderr>'. Heurística: dentro de um trecho entre aspas duplas, `$` seguido de [#?$!@*0-9-] e não precedido de `\` → WEAK 'the shell expands $# inside double quotes (here: …) — escape it (\$#) or use single quotes'. Execução: exit 127 ou 2 com stderr 'syntax error'/'unexpected' → saída e LOG dizem 'broken command (exit 127: not found)' além do FAIL. Teste com o comando literal do gia.
  - verificação: `node --test tests/verify_lint_shell.test.mjs` exits 0
  - done: 2026-12-03 19:15 — verify: shellPitfalls ($# etc. dentro de aspas duplas, inclusive aninhado em $( )) → WEAK; shellSyntax (bash -n) → BROKEN no --lint; exit 127 / erro de sintaxe → rec.broken e 'broken command' na saída/LOG · files: scripts/verify.mjs, tests/verify_lint_shell.test.mjs
- [x] T4.2 `| repeat: 3` roda o comando 3 vezes; passa só com 3/3; o registro e a saída dizem "2/3 runs passed" quando u… (D5) | files: scripts/verify.mjs, scripts/state.mjs, tests/verify_repeat.test.mjs | by: subagent
  - contexto: scripts/state.mjs parseDone (campos | after: | files:), verify.mjs runCriterion/logRun.
  - como: parseDone lê `| repeat: N` (1–20) em c.repeat. runCriterion roda N vezes (para no tempo limite total), record: exit 0 só se todas, `runs: N, passed: k`; saída/LOG 'k/N runs passed'. Teste: comando que falha na 2ª execução via arquivo contador → FAIL com '2/3 runs passed'; repeat ausente = 1 execução.
  - verificação: `node --test tests/verify_repeat.test.mjs` exits 0
  - done: 2026-12-03 19:16 — parseDone lê | repeat: N (1–20, fora do hash); runCriterion roda N vezes, passa só N/N; registro runs/passed; LOG e CLI 'k/N runs passed' · files: scripts/state.mjs, scripts/verify.mjs, tests/verify_repeat.test.mjs

## Etapa 5 — D8 + D16 · paralelo
> Paralelo: D8, D16 não dependem entre si e tocam arquivos diferentes (depois de D5, D7, D1, D2, D6, D9, D13, D15) — um subagente por passo, todos no mesmo turno.
- [x] T5.1 `verify.mjs --verifier` não escreve entrada no LOG; `verification.mjs record` põe na entrada da rodada um res… (D8) | files: scripts/verify.mjs, scripts/verification.mjs, tests/verifier_log.test.mjs | by: subagent
  - contexto: scripts/verify.mjs logRun/main (--verifier), scripts/verification.mjs record (entrada do LOG da rodada; pending.started), evidence.jsonl (registros com at).
  - como: verify.mjs: com --verifier não chama logRun (evidência continua gravada, com `by: 'verifier'`). verification.mjs record: contar registros de evidence.jsonl com by verifier entre pending.started e agora → linha 'verifier ran N command(s): x/y passed' no corpo da entrada da rodada. Teste: 3 chamadas --verifier não criam entrada 'verify.mjs:'; record inclui a linha.
  - verificação: `node --test tests/verifier_log.test.mjs` exits 0
  - done: 2026-12-03 19:17 — verify --verifier: sem entrada no LOG, evidência by: verifier; record resume 'verifier ran N command(s) on M criteria: x/M passed' · files: scripts/verification.mjs, scripts/verify.mjs, tests/verifier_log.test.mjs
- [x] T5.2 references/ e docs/ descrevem cada comportamento novo: `## Environment` do SPEC, `repeat:`, `stop_reason: use… (D16) | files: references/**, docs/** | by: subagent
  - contexto: references/state-files.md, verifier.md, budget-and-models.md, environments.md, follow-up.md; docs/commands.md, configuration.md, how-it-works.md; SKILL.md só se couber no limite (tests/skill_size.test.mjs).
  - como: Documentar: SPEC `## Environment` (NOME=valor, selado), `| repeat: N`, stop_reason user, `guard.mjs ack … --all-protected`/vários ids, limite de rodadas por follow-up, reinstalação de hooks no new-run, saída de testes vazia = FAIL, lint de shell, rodada delta ignorando dirs. Rodar o grep do D16.
  - verificação: `grep -q "repeat:" references/state-files.md && grep -q "stop_reason" references/state-files.md && grep -q "user" references/state-files.md && grep -q "## Environment" references/state-files.md && grep -q -- "--all-protected" references/verifier.md docs/commands.md && grep -qi "follow-up" references/budget-and-models.md && grep -qi "new-run" references/environments.md` exits 0
  - done: 2026-12-03 19:18 — references (state-files, verifier, budget-and-models, follow-up, environments), docs (commands, how-it-works) e template STATE.md descrevem env do SPEC, empty_run, lint de shell, repeat, stop_reason user, ack em lote, rodadas por follow-up, hooks no new-run, spawn hook, REPORT/scope · files: docs/commands.md, docs/how-it-works.md, docs/specs/run-findings-dec.md, references/budget-and-models.md, references/environments.md, references/follow-up.md, references/state-files.md, references/verifier.md

## Etapa 6 — D19 · sequencial
> Sequencial: D19 sozinho; depois de D5.
- [x] T6.1 `weakCriterion` não dá WEAK para: "run" dentro de caminho (`run-findings-dec.md`), critério que diz "content … (D19) | files: scripts/verify.mjs, tests/lint_false_weak.test.mjs | by: subagent
  - contexto: scripts/verify.mjs weakCriterion (REPEAT, INSPECT, BEHAVIOUR); tests existentes de weakCriterion (grep 'weakCriterion' tests/).
  - como: BEHAVIOUR testado no texto sem caminhos/arquivos (remover tokens com / ou .ext e trechos entre crases antes do teste); 'content check'/'checagem de conteúdo' no texto suprime o aviso de inspeção; REPEAT ignora texto entre crases e não dispara quando c.repeat existe ou o texto cita `repeat:`. Testes com os 3 falsos desta run + os 2 verdadeiros do avizo continuando WEAK.
  - verificação: `node --test tests/lint_false_weak.test.mjs` exits 0
  - done: 2026-12-03 19:18 — weakCriterion: limpa crases e tokens de caminho antes de BEHAVIOUR/REPEAT; 'content check' suprime INSPECT; repeat:/c.repeat e negação suprimem REPEAT; 'second time' passa a ser detectado · files: scripts/verify.mjs, tests/lint_false_weak.test.mjs

## Riscos conhecidos
- Vários passos tocam verify.mjs/verification.mjs/plan.mjs → etapas sequenciadas por after:; cada subagente só toca os files: do passo.
- Mudança de saída quebrar teste existente (mensagens) → suíte inteira ao fim de cada passo.
- SKILL.md passar do limite de tamanho → docs nas references, SKILL.md só se couber.

## Etapa 7 — achados da rodada early 1 · paralelo
- [x] T7.1 status/summary por follow-up; spawn hook: sem auto-start em verifier, second verifier não deduplicado (D20) | files: scripts/status.mjs, scripts/summary.mjs, scripts/spawn-hook.mjs, tests/early_round_findings.test.mjs | by: subagent
  - contexto: scripts/verification.mjs sinceReopen(d) (export) e budgetLines; scripts/status.mjs l.52 (`round ${s.verification_round}/${s.max_rounds}`), scripts/summary.mjs ~l.63 (verification_round/max_rounds); scripts/spawn-hook.mjs decide()/recent()/secondVerifier()/markStarted call.
  - como: status/summary: quando sinceReopen existe, número = rodadas regulares desde ele (readRounds), texto 'round n/max since follow-up K (run total T)'; summary ganha campos round_since_followup/followup. spawn-hook: pular markStarted quando cls === 'verifier'; quando secondVerifier() devolve número, registrar mesmo se recent() achar duplicata. Testes.
  - verificação: `node --test tests/early_round_findings.test.mjs` exits 0
  - done: 2026-12-03 19:17 — summary/status: round desde o follow-up (run total); spawn-hook: sem markStarted em verifier, second verifier registrado mesmo se duplicata · files: scripts/spawn-hook.mjs, scripts/status.mjs, scripts/summary.mjs, tests/early_round_findings.test.mjs
- [x] T7.2 record --early cobra só o escopo congelado no scope (D21) | after: T5.1 | files: scripts/verification.mjs, tests/early_scope_frozen.test.mjs | by: subagent
  - contexto: scripts/verification.mjs scope --early grava verification/pending.json (started, early); record calcula 'in scope but not judged' com o escopo atual.
  - como: scope grava em pending.json a lista `judge` (ids); record usa essa lista quando existe (fallback: cálculo atual). Teste: scope --early com D1, depois D2 entregue, verificador julga só D1 → record APPROVED sem INCOMPLETE.
  - verificação: `node --test tests/early_scope_frozen.test.mjs` exits 0
  - done: 2026-12-03 19:18 — scope grava judge:[ids] no pending.json; record usa esse escopo congelado para 'in scope but not judged' (fallback ao cálculo atual) · files: scripts/verification.mjs, tests/early_scope_frozen.test.mjs

## Etapa 8 — achados do code review · paralelo por arquivo
- [x] T8.1 verify.mjs: emptyRun ancorado (D22) → Environment só palavra de shell + lint sobre prefixo (D23) → broken só do shell externo, sh -n, verificador loga falhas (D26) (D22, D23, D26) | files: scripts/verify.mjs, tests/review_empty_run.test.mjs, tests/review_spec_env.test.mjs, tests/review_broken_verifier.test.mjs | by: subagent
  - contexto: achados do code review (LOG 'hook done: post_verification'); scripts/verify.mjs emptyRun/specEnv/runCriterion/shellSyntax/main.
  - como: ver critérios D22, D23, D26; um subagente faz os três em sequência (mesmo arquivo).
  - verificação: os três arquivos de teste + suíte de verify existente
  - done: 2026-12-03 19:28 — emptyRun ancorado (ignora subtestes TAP, null com contagem de aprovados); Environment só palavra de shell (specEnvProblems, ENV BROKEN no lint, lint sobre prefixo, broken_in SPEC); broken só com erro do shell externo, not_runnable no resto, sh -n, verificador loga quando falha · files: scripts/verify.mjs, tests/review_broken_verifier.test.mjs, tests/review_empty_run.test.mjs, tests/review_spec_env.test.mjs
- [x] T8.2 state.mjs: repeat no hash quando presente (D24) | files: scripts/state.mjs, tests/review_repeat_hash.test.mjs | by: subagent
  - contexto: state.mjs parseDone/criterionHash; guard.mjs compara hash do lock.
  - como: incluir ` | repeat: N` no texto do hash só quando c.repeat existe.
  - verificação: `node --test tests/review_repeat_hash.test.mjs` exits 0
  - done: 2026-12-03 19:26 — parseDone: repeat entra no hash só quando presente; teste antigo que fixava o hash igual corrigido · files: scripts/state.mjs, tests/review_repeat_hash.test.mjs
- [x] T8.3 spawn-hook/plan: markStarted com post_plan e classes; secondVerifier só sem duplicata; refused fora da dedupe (D25) | files: scripts/spawn-hook.mjs, scripts/plan.mjs, tests/review_spawn_hook.test.mjs | by: subagent
  - contexto: spawn-hook decide/recent/spawnEntries/secondVerifier; plan.mjs markStarted, hookPending (hook.mjs), syncState.
  - como: ver critério D25.
  - verificação: `node --test tests/review_spawn_hook.test.mjs` exits 0
  - done: 2026-12-03 19:27 — markStarted respeita post_plan pendente e chama syncState; auto-start só implement/mechanical/complex; secondVerifier ignora registro manual duplicado; spawn refused fora da dedupe; dedupe por ids só com mesma classe/modelo ou unclassified · files: scripts/plan.mjs, scripts/spawn-hook.mjs, tests/review_spawn_hook.test.mjs
- [x] T8.4 docs corrigidas (D27) | after: T8.1, T8.2, T8.3 | files: references/**, docs/** | by: subagent
  - contexto: achados de docs do review.
  - como: corrigir as frases apontadas conforme o código final.
  - verificação: comando do D27
  - done: 2026-12-03 19:29 — docs alinhadas ao código: total de rodadas em status/summary/record (não no REPORT), FAIL com anotação broken/not runnable, emptyRun ancorado, Environment palavra única, repeat no fingerprint, auto-start do spawn hook como é · files: docs/commands.md, docs/how-it-works.md, docs/specs/run-findings-dec.md, references/budget-and-models.md, references/environments.md, references/follow-up.md, references/state-files.md, references/verifier.md

## Etapa 9 — achados da rodada 2 · sequencial
- [x] T9.1 broken_in só pelo prefixo; vitest/jest todos pulados; sh -n nas docs (D28) | files: scripts/verify.mjs, tests/review_round2.test.mjs, docs/how-it-works.md, docs/specs/run-findings-dec.md | by: subagent
  - contexto: verify.mjs runCriterion (broken_in), emptyRun; rodada 2 (verification/round-2.md, achados gerais).
  - como: broken_in só se shellSyntax(prefix) falha ou o prefixo sozinho sai com erro do shell; emptyRun com regex de resumo vitest/jest só-skipped e strip de ANSI; trocar bash -n por sh -n nas docs.
  - verificação: comando do D28
  - done: 2026-12-03 19:34 — broken_in só quando o prefixo falha (envPrefixBroken); emptyRun: vitest/jest todos pulados + strip ANSI; sh -n nas docs · files: docs/how-it-works.md, docs/specs/run-findings-dec.md, scripts/verify.mjs, tests/review_round2.test.mjs
- [x] T9.2 envPrefixBroken: erro do shell externo no stderr do prefixo isolado também culpa o Environment, mesmo com status 0 (D23 rework) | files: scripts/verify.mjs, tests/review_spec_env.test.mjs | by: subagent
  - verificação: `node --test tests/review_spec_env.test.mjs tests/review_round2.test.mjs`
  - done: 2026-12-03 19:38 — envPrefixBroken: erro do shell externo no stderr do prefixo culpa o Environment mesmo com status 0; teste ponta a ponta · files: scripts/verify.mjs, tests/review_spec_env.test.mjs
- [x] T9.3 envPrefixBroken com o mesmo cwd e env do comando real (D28 rework) | files: scripts/verify.mjs, tests/review_round2.test.mjs | by: subagent
  - verificação: `node --test tests/review_round2.test.mjs tests/review_spec_env.test.mjs`
  - done: 2026-12-03 19:41 — envPrefixBroken roda o prefixo com cwd: root e o mesmo env do comando (cmdEnv) · files: scripts/verify.mjs, tests/review_round2.test.mjs

## Etapa 10 — follow-up 1: atritos do motor · paralelo por arquivo
- [x] T10.1 plan.mjs: "ready now" respeita `after:` de passo (D30) → aviso de passo rápido ignora subagente com spawn no LOG (D32) | files: scripts/plan.mjs, tests/followup_ready_after.test.mjs, tests/followup_fast_warning.test.mjs | by: subagent
  - contexto: plan.mjs:146 (ready now), parse do PLAN.md, aviso "closed Ns after its start" em done.
  - verificação: `node --test tests/followup_ready_after.test.mjs tests/followup_fast_warning.test.mjs tests/plan.test.mjs`
  - done: 2026-12-03 19:49 — readySteps honra after: do passo (T…/D…); aviso de passo rápido pulado com by: subagent + spawn no LOG · files: scripts/plan.mjs, tests/followup_fast_warning.test.mjs, tests/followup_ready_after.test.mjs
- [x] T10.2 verification.mjs: record [!]→[x] (D31) → sinceReopen sem ambiguidade + TOOLING em qualquer profundidade (D34) | files: scripts/verification.mjs, tests/followup_record_flip.test.mjs, tests/followup_verification_lows.test.mjs | by: subagent
  - verificação: os dois testes + tests/verification*.test.mjs
  - done: 2026-12-03 19:49 — record volta [!]→[x] com evidência passando (manual: pela rodada); roundsSinceReopen pela ordem do LOG; TOOLING em qualquer profundidade · files: scripts/verification.mjs, tests/followup_record_flip.test.mjs, tests/followup_verification_lows.test.mjs
- [x] T10.3 guard.mjs: baseline de não rastreados no selo + `guard.mjs scope` + `--all-protected` com um check (D33) | files: scripts/guard.mjs, tests/followup_scope_check.test.mjs | by: subagent
  - verificação: `node --test tests/followup_scope_check.test.mjs tests/guard*.test.mjs`
  - done: 2026-12-03 19:49 — selo grava preexisting (path→sha, untracked-files=all); guard.mjs scope <dir> <prefixo|glob…>; --all-protected um check · files: scripts/guard.mjs, tests/followup_scope_check.test.mjs
- [x] T10.4 verify.mjs: repeat timeout/duração, shellPitfalls, `ℹ tests 0`, teste com nome fiel (D35) | files: scripts/verify.mjs, tests/followup_verify_lows.test.mjs, tests/review_spec_env.test.mjs | by: subagent
  - verificação: comando do D35 + testes verify_*
  - done: 2026-12-03 19:49 — repeat com orçamento total e duration_each_s; shellPitfalls sem $?/$$/$!; emptyRun aceita ℹ do reporter spec; teste renomeado · files: scripts/verify.mjs, tests/followup_verify_lows.test.mjs, tests/review_spec_env.test.mjs
- [x] T10.5 stop-hook.mjs: libera o turno quando só há subagentes/verificador e nada pronto (D29); + summary.mjs usa roundsSinceReopen; state.mjs parsePlan trata `after:` de passo como campo | after: T10.1 | files: scripts/stop-hook.mjs, scripts/summary.mjs, scripts/state.mjs, tests/followup_stop_idle.test.mjs | by: subagent
  - verificação: `node --test tests/followup_stop_idle.test.mjs tests/stop_hook*.test.mjs`
  - done: 2026-12-03 19:51 — stop hook libera o turno (sem gastar n/30) quando só há subagentes e nada pronto, ou rodada aberta com tudo feito; summary.mjs usa roundsSinceReopen; parsePlan trata after:/depois: como campo · files: scripts/state.mjs, scripts/stop-hook.mjs, scripts/summary.mjs, tests/followup_stop_idle.test.mjs
- [x] T10.6 docs + SKILL.md (D36) | after: T10.1, T10.2, T10.3, T10.4, T10.5 | files: SKILL.md, references/**, docs/** | by: subagent
  - verificação: comando do D36
  - done: 2026-12-03 19:52 — SKILL.md recomenda guard.mjs scope no Nothing broken; references: scope, stop hook ocioso, after: de passo, record [!]→[x], repeat orçamento, pitfalls, TOOLING, aviso rápido; commands.md · files: docs/commands.md, docs/how-it-works.md, docs/specs/run-findings-dec.md, references/budget-and-models.md, references/environments.md, references/follow-up.md, references/parallel.md, references/state-files.md, references/verifier.md, SKILL.md

## Etapa 11 — achados da rodada 6 · paralelo por arquivo
- [x] T11.1 guard.mjs scope: nomes não-ASCII (-z / core.quotePath=false), prefixo com fronteira de diretório, sem trim, não rastreado pré-existente apagado conta (D33 rework) | files: scripts/guard.mjs, tests/followup_scope_check.test.mjs | by: subagent
  - done: 2026-12-03 19:58 — scope com -z e core.quotePath=false (nomes acentuados), prefixo com fronteira de diretório, pré-existente apagado conta · files: scripts/guard.mjs, tests/followup_scope_check.test.mjs
- [x] T11.2 stop hook: rodada aberta = openRound (regular, recente); parseDone sem after: duplicado (D37) | files: scripts/stop-hook.mjs, scripts/state.mjs, tests/followup_round6.test.mjs | by: subagent
  - done: 2026-12-03 19:59 — stop hook usa openRound (regular, < 3h) para rodada aberta; parseDone sem after: duplicado (after de critério só D…, case-insensitive); after: de passo movido para parsePlan; fixture de followup_stop_idle com started atual (a regra nova acertadamente rejeita 2026-11-15) · files: scripts/state.mjs, scripts/stop-hook.mjs, tests/followup_round6.test.mjs
- [x] T11.3 record flip com hash atual; spawnedFor minuto anterior; verifier.md fiel (D38) | files: scripts/verification.mjs, scripts/plan.mjs, references/verifier.md, tests/followup_round6b.test.mjs | by: subagent
  - done: 2026-12-03 19:58 — record só volta [!]→[x] com evidência do hash atual; spawnedFor aceita spawn do minuto anterior; verifier.md fiel; fixture de followup_record_flip usa hash real · files: references/verifier.md, scripts/plan.mjs, scripts/verification.mjs, tests/followup_round6b.test.mjs
