# Report — run-findings-dec

**Status: DONE** — itens 1–9 e, no follow-up 1, os atritos que a própria run revelou (stop hook ocioso, `after:` de passo, record [!]→[x], aviso de passo rápido, `guard.mjs scope`, lows) — 38/38 critérios, rodada final APPROVED, 523 testes verdes; D18 passou depois que o commit do usuário (f91bf4d) levou os arquivos externos · 38/38 criteria passed · 6 verification round(s) + 1 early · 55m active

## ⚠ Assumptions made without a gate / provisional criteria corrected

- D20 is provisional (no gate): (provisional) (R5, R9, R14) — achados da rodada early 1: `status.mjs` e `summary.mjs` mostram a rodada contada desde o último follow-up (co…
- D21 is provisional (no gate): (provisional) (R14) — `verification.mjs record --early` cobra só os critérios que estavam no escopo quando a rodada abriu (gravado pelo `sc…
- D22 is provisional (no gate): (provisional) (R3) — code review [blocking]: `emptyRun` só reconhece a linha de resumo real de cada runner (ancorada), ignora nomes de subt…
- D23 is provisional (no gate): (provisional) (R2, R4) — code review [high]: linha do `## Environment` com valor que não é uma palavra de shell (texto depois do valor, `;`…
- D24 is provisional (no gate): (provisional) (R12) — code review [high]: `| repeat: N` entra no fingerprint do critério quando presente (sem mudar o hash de critérios sem…
- D25 is provisional (no gate): (provisional) (R9, R8, R14) — code review [high/medium]: auto-start do spawn hook não acontece com o post_plan pendente e só para classes i…
- D26 is provisional (no gate): (provisional) (R4, R8) — code review [medium]: "broken command" só quando o erro vem do shell externo (`sh: …`/`/bin/sh: -c:`) e usa o stde…
- D27 is provisional (no gate): (provisional) (R15) — content check: docs corrigidas onde o review achou divergência do código (references/follow-up.md e budget-and-models…
- D28 is provisional (no gate): (provisional) (R3, R4) — achados medium da rodada 2: `broken_in: "SPEC.md Environment"` só quando o prefixo sozinho falha (linhas inválidas…
- D29 is provisional (no gate): (provisional) (R17) — stop hook deixa o turno terminar quando todo passo em andamento é de subagente e nada está pronto (ou só a rodada do …
- D30 is provisional (no gate): (provisional) (R18) — `after: T8.1, T8.2` num passo do PLAN.md tira esse passo do "ready now" até T8.1 e T8.2 estarem [x]
- D31 is provisional (no gate): (provisional) (R19) — `record` de uma rodada que aprova um critério `[!]` com evidência passando marca `[x]`; com evidência falhando contin…
- D32 is provisional (no gate): (provisional) (R20) — passo `by: subagent` com spawn registrado no LOG fechado em segundos não gera o aviso de passo rápido; passo `by: mai…
- D33 is provisional (no gate): (provisional) (R21) — `guard.mjs scope` ignora arquivo não rastreado que já existia no selo e não mudou, pega um criado depois fora dos cam…
- D34 is provisional (no gate): (provisional) (R22) — sinceReopen sem ambiguidade de minuto; TOOLING em qualquer profundidade (`packages/a/coverage/x` não deixa a rodada f…
- D35 is provisional (no gate): (provisional) (R22) — repeat com timeout total e duration_s real; shellPitfalls sem `$?`/`$$`/`$!`; emptyRun reconhece `ℹ tests 0` do repor…
- D36 is provisional (no gate): (provisional) (R21, R15) — content check: docs descrevem `guard.mjs scope` (e o critério de escopo recomendado no SKILL.md/references usa e…
- D37 is provisional (no gate): (provisional) (R17) — achados da rodada 6: o stop hook só considera rodada aberta uma rodada regular recente (mesma regra de `openRound`: e…
- D38 is provisional (no gate): (provisional) (R19, R20) — achados low da rodada 6: record só volta [!]→[x] com evidência do hash atual do critério; `spawnedFor` aceita sp…

## O que foi feito

Passos: 35/35 (100%) · 11 etapas (5 em paralelo)

### Etapa 1 — D1 + D2 + D6 + D10 · parallel

| Passo | Critérios | Por | O que foi entregue |
|---|---|---|---|
| ✅ T1.1 content check: `docs/specs/run-findings-dec.md` existe e tem uma seção por item… | D1 | subagent | 2026-12-03 19:11 — docs/specs/run-findings-dec.md: contexto + seções 1–10 (Observado/Decisão/Fora) mapeadas para R2–R16 · files: docs/specs/run-findings-dec.md |
| ✅ T1.2 `NOME=valor` na seção `## Environment` do SPEC.md chega a todo comando do verif… | D2 | subagent | 2026-12-03 19:12 — specEnv(d) lê NOME=valor de SPEC ## Environment/Ambiente; runCriterion prefixa export; registro com env:[nomes]; guard seal grava env_sha e check acusa env-changed (não ackável) · files: scripts/guard.mjs, scripts/verify.mjs, tests/verify_env.test.mjs |
| ✅ T1.3 após "follow-up N — reopened" no LOG, `budgetLines` conta só as rodadas regular… | D6 | subagent | 2026-12-03 19:12 — sinceReopen(d) acha o último 'follow-up N — reopened' no LOG; budgetLines conta rodadas regulares desde ele (linha mostra total da run), ⛔ só nessa contagem; early corrigido na revisão · files: scripts/verification.mjs, tests/round_limit_followup.test.mjs |
| ✅ T1.4 spawn hook: (a) não registra spawn quando um registro dos últimos minutos já ci… | D10 | subagent | 2026-12-03 19:13 — spawn-hook: dedupe por descrição ou ids em 10 min; markStarted (plan.mjs) inicia passos pendentes citados só na descrição; '— second verifier for round N' com rodada aberta · files: scripts/plan.mjs, scripts/spawn-hook.mjs, tests/spawn_hook_more.test.mjs |

### Etapa 2 — D11 + D13 + D14 + D15 · parallel

| Passo | Critérios | Por | O que foi entregue |
|---|---|---|---|
| ✅ T2.1 "context handoff skipped" com o mesmo motivo é registrado uma vez por run; repe… | D11 | subagent | 2026-12-03 19:15 — plan start: 'context handoff skipped' com o mesmo '- why:' já no LOG não é registrado de novo (só console) · files: scripts/plan.mjs, tests/handoff_once.test.mjs |
| ✅ T2.2 REPORT lista sob um aviso os critérios que nenhuma rodada independente julgou; … | D13 | subagent | 2026-12-03 19:13 — report: seção critérios sem julgamento de rodada independente (self-check não conta); stop_reason user → 'Paused by the user' em REPORT/status/MCP; idioma pelo config language · files: scripts/mcp-server.mjs, scripts/report.mjs, scripts/status.mjs, tests/report_unjudged_user_pause.test.mjs |
| ✅ T2.3 `usage.mjs --check`: um aviso cujos ids são subconjunto de um já mostrado não é… | D14 | subagent | 2026-12-03 19:13 — usage: warningKey troca listas de ids por <ids>, meta.warned_ids; subconjunto vai para 'still open'; waves: isTestGlob fora do cálculo de guarda-chuva e vários guarda-chuvas numa linha · files: scripts/usage.mjs, scripts/waves.mjs, tests/plan_warnings_dedupe.test.mjs |
| ✅ T2.4 com só o Stop hook instalado (escopo do projeto), `new-run.sh` instala os hooks… | D15 | subagent | 2026-12-03 19:14 — new-run.sh completa hooks faltantes (install-hook no mesmo escopo, --shared se Stop em settings.json; nada se só user/sem Stop) e loga 'hooks completed' · files: scripts/new-run.sh, tests/hooks_reinstall.test.mjs |

### Etapa 3 — D3 + D7 + D9 + D12 · parallel

| Passo | Critérios | Por | O que foi entregue |
|---|---|---|---|
| ✅ T3.1 comando que sai 0 sem executar teste (pytest "no tests ran" / todos skipped, vi… | D3 | subagent | 2026-12-03 19:14 — emptyRun(output) reconhece pytest/vitest/jest/mocha/node --test sem testes; runCriterion grava exit 1, exit_raw 0, empty_run; LOG/CLI 'no test ran: …' · files: scripts/verify.mjs, tests/verify_empty.test.mjs |
| ✅ T3.2 arquivos alterados sob o state dir, `.agents/skills/` `.claude/skills/` `.codex… | D7 | subagent | 2026-12-03 19:14 — scope(): test-results/ coverage/ playwright-report/ no TOOLING e inState(d) tira o state dir de changed/orphans · files: scripts/verification.mjs, tests/verification_delta.test.mjs |
| ✅ T3.3 `guard.mjs ack <dir> <id1> <id2> …` e `guard.mjs ack <dir> --all-protected` rec… | D9 | subagent | 2026-12-03 19:15 — guard: ackMany (valida tudo antes, uma entrada 'integrity ack: N findings'); CLI ack com vários ids e --all-protected (só os ainda não reconhecidos) · files: scripts/guard.mjs, tests/guard_ack_batch.test.mjs |
| ✅ T3.4 `changedFiles` (e assim REPORT / `plan.mjs report`) exclui `.agents/skills/`, `… | D12 | subagent | 2026-12-03 19:15 — changedFiles exclui .agents/.claude/.codex/.gemini skills/ (git); walkChanged já ignorava · files: scripts/plan.mjs, tests/changed_files_skills.test.mjs |

### Etapa 4 — D4 → D5 · sequential

| Passo | Critérios | Por | O que foi entregue |
|---|---|---|---|
| ✅ T4.1 `verify.mjs --lint` marca BROKEN um comando com erro de sintaxe (`bash -n`) e W… | D4 | subagent | 2026-12-03 19:15 — verify: shellPitfalls ($# etc. dentro de aspas duplas, inclusive aninhado em $( )) → WEAK; shellSyntax (bash -n) → BROKEN no --lint; exit 127 / erro de sintaxe → rec.broken e 'broken command' na saída/LOG · files: scripts/verify.mjs, tests/verify_lint_shell.test.mjs |
| ✅ T4.2 `\| repeat: 3` roda o comando 3 vezes; passa só com 3/3; o registro e a saída di… | D5 | subagent | 2026-12-03 19:16 — parseDone lê \| repeat: N (1–20, fora do hash); runCriterion roda N vezes, passa só N/N; registro runs/passed; LOG e CLI 'k/N runs passed' · files: scripts/state.mjs, scripts/verify.mjs, tests/verify_repeat.test.mjs |

### Etapa 5 — D8 + D16 · parallel

| Passo | Critérios | Por | O que foi entregue |
|---|---|---|---|
| ✅ T5.1 `verify.mjs --verifier` não escreve entrada no LOG; `verification.mjs record` p… | D8 | subagent | 2026-12-03 19:17 — verify --verifier: sem entrada no LOG, evidência by: verifier; record resume 'verifier ran N command(s) on M criteria: x/M passed' · files: scripts/verification.mjs, scripts/verify.mjs, tests/verifier_log.test.mjs |
| ✅ T5.2 references/ e docs/ descrevem cada comportamento novo: `## Environment` do SPEC… | D16 | subagent | 2026-12-03 19:18 — references (state-files, verifier, budget-and-models, follow-up, environments), docs (commands, how-it-works) e template STATE.md descrevem env do SPEC, empty_run, lint de shell, repeat, stop_reason user, ack em lote, rodadas por follow-up, hooks no new-run, spawn hook, REPORT/scope · files: docs/commands.md, docs/how-it-works.md, docs/specs/run-findings-dec.md, references/budget-and-models.md, references/environments.md, references/follow-up.md, references/state-files.md, references/verifier.md |

### Etapa 6 — D19 · sequential

| Passo | Critérios | Por | O que foi entregue |
|---|---|---|---|
| ✅ T6.1 `weakCriterion` não dá WEAK para: "run" dentro de caminho (`run-findings-dec.md… | D19 | subagent | 2026-12-03 19:18 — weakCriterion: limpa crases e tokens de caminho antes de BEHAVIOUR/REPEAT; 'content check' suprime INSPECT; repeat:/c.repeat e negação suprimem REPEAT; 'second time' passa a ser detectado · files: scripts/verify.mjs, tests/lint_false_weak.test.mjs |

### Etapa 7 — achados da rodada early 1 · parallel

| Passo | Critérios | Por | O que foi entregue |
|---|---|---|---|
| ✅ T7.1 status/summary por follow-up; spawn hook: sem auto-start em verifier, second ve… | D20 | subagent | 2026-12-03 19:17 — summary/status: round desde o follow-up (run total); spawn-hook: sem markStarted em verifier, second verifier registrado mesmo se duplicata · files: scripts/spawn-hook.mjs, scripts/status.mjs, scripts/summary.mjs, tests/early_round_findings.test.mjs |
| ✅ T7.2 record --early cobra só o escopo congelado no scope (D21) \| after: T5.1 | — | subagent | 2026-12-03 19:18 — scope grava judge:[ids] no pending.json; record usa esse escopo congelado para 'in scope but not judged' (fallback ao cálculo atual) · files: scripts/verification.mjs, tests/early_scope_frozen.test.mjs |

### Etapa 0 — — · sequential

| Passo | Critérios | Por | O que foi entregue |
|---|---|---|---|
| ✅ T8.1 verify.mjs: emptyRun ancorado (D22) → Environment só palavra de shell + lint so… | D22, D23, D26 | subagent | 2026-12-03 19:28 — emptyRun ancorado (ignora subtestes TAP, null com contagem de aprovados); Environment só palavra de shell (specEnvProblems, ENV BROKEN no lint, lint sobre prefixo, broken_in SPEC); broken só com erro do shell externo, not_runnable no resto, sh -n, verificador loga quando falha · files: scripts/verify.mjs, tests/review_broken_verifier.test.mjs, tests/review_empty_run.test.mjs, tests/review_spec_env.test.mjs |
| ✅ T8.2 state.mjs: repeat no hash quando presente (D24) | D24 | subagent | 2026-12-03 19:26 — parseDone: repeat entra no hash só quando presente; teste antigo que fixava o hash igual corrigido · files: scripts/state.mjs, tests/review_repeat_hash.test.mjs |
| ✅ T8.3 spawn-hook/plan: markStarted com post_plan e classes; secondVerifier só sem dup… | D25 | subagent | 2026-12-03 19:27 — markStarted respeita post_plan pendente e chama syncState; auto-start só implement/mechanical/complex; secondVerifier ignora registro manual duplicado; spawn refused fora da dedupe; dedupe por ids só com mesma classe/modelo ou unclassified · files: scripts/plan.mjs, scripts/spawn-hook.mjs, tests/review_spawn_hook.test.mjs |
| ✅ T8.4 docs corrigidas (D27) \| after: T8.1, T8.2, T8.3 | — | subagent | 2026-12-03 19:29 — docs alinhadas ao código: total de rodadas em status/summary/record (não no REPORT), FAIL com anotação broken/not runnable, emptyRun ancorado, Environment palavra única, repeat no fingerprint, auto-start do spawn hook como é · files: docs/commands.md, docs/how-it-works.md, docs/specs/run-findings-dec.md, references/budget-and-models.md, references/environments.md, references/follow-up.md, references/state-files.md, references/verifier.md |

### Etapa 9 — achados da rodada 2 · sequential

| Passo | Critérios | Por | O que foi entregue |
|---|---|---|---|
| ✅ T9.1 broken_in só pelo prefixo; vitest/jest todos pulados; sh -n nas docs (D28) | D28 | subagent | 2026-12-03 19:34 — broken_in só quando o prefixo falha (envPrefixBroken); emptyRun: vitest/jest todos pulados + strip ANSI; sh -n nas docs · files: docs/how-it-works.md, docs/specs/run-findings-dec.md, scripts/verify.mjs, tests/review_round2.test.mjs |
| ✅ T9.2 envPrefixBroken: erro do shell externo no stderr do prefixo isolado também culp… | D23 | subagent | 2026-12-03 19:38 — envPrefixBroken: erro do shell externo no stderr do prefixo culpa o Environment mesmo com status 0; teste ponta a ponta · files: scripts/verify.mjs, tests/review_spec_env.test.mjs |
| ✅ T9.3 envPrefixBroken com o mesmo cwd e env do comando real (D28 rework) | D28 | subagent | 2026-12-03 19:41 — envPrefixBroken roda o prefixo com cwd: root e o mesmo env do comando (cmdEnv) · files: scripts/verify.mjs, tests/review_round2.test.mjs |

### Etapa 0 — — · sequential

| Passo | Critérios | Por | O que foi entregue |
|---|---|---|---|
| ✅ T10.1 plan.mjs: "ready now" respeita `after:` de passo (D30) → aviso de passo rápido … | D32 | subagent | 2026-12-03 19:49 — readySteps honra after: do passo (T…/D…); aviso de passo rápido pulado com by: subagent + spawn no LOG · files: scripts/plan.mjs, tests/followup_fast_warning.test.mjs, tests/followup_ready_after.test.mjs |
| ✅ T10.2 verification.mjs: record [!]→[x] (D31) → sinceReopen sem ambiguidade + TOOLING … | D34 | subagent | 2026-12-03 19:49 — record volta [!]→[x] com evidência passando (manual: pela rodada); roundsSinceReopen pela ordem do LOG; TOOLING em qualquer profundidade · files: scripts/verification.mjs, tests/followup_record_flip.test.mjs, tests/followup_verification_lows.test.mjs |
| ✅ T10.3 guard.mjs: baseline de não rastreados no selo + `guard.mjs scope` + `--all-prot… | D33 | subagent | 2026-12-03 19:49 — selo grava preexisting (path→sha, untracked-files=all); guard.mjs scope <dir> <prefixo\|glob…>; --all-protected um check · files: scripts/guard.mjs, tests/followup_scope_check.test.mjs |
| ✅ T10.4 verify.mjs: repeat timeout/duração, shellPitfalls, `ℹ tests 0`, teste com nome … | D35 | subagent | 2026-12-03 19:49 — repeat com orçamento total e duration_each_s; shellPitfalls sem $?/$$/$!; emptyRun aceita ℹ do reporter spec; teste renomeado · files: scripts/verify.mjs, tests/followup_verify_lows.test.mjs, tests/review_spec_env.test.mjs |
| ✅ T10.5 stop-hook.mjs: libera o turno quando só há subagentes/verificador e nada pronto… | — | subagent | 2026-12-03 19:51 — stop hook libera o turno (sem gastar n/30) quando só há subagentes e nada pronto, ou rodada aberta com tudo feito; summary.mjs usa roundsSinceReopen; parsePlan trata after:/depois: como campo · files: scripts/state.mjs, scripts/stop-hook.mjs, scripts/summary.mjs, tests/followup_stop_idle.test.mjs |
| ✅ T10.6 docs + SKILL.md (D36) \| after: T10.1, T10.2, T10.3, T10.4, T10.5 | — | subagent | 2026-12-03 19:52 — SKILL.md recomenda guard.mjs scope no Nothing broken; references: scope, stop hook ocioso, after: de passo, record [!]→[x], repeat orçamento, pitfalls, TOOLING, aviso rápido; commands.md · files: docs/commands.md, docs/how-it-works.md, docs/specs/run-findings-dec.md, references/budget-and-models.md, references/environments.md, references/follow-up.md, references/parallel.md, references/state-files.md, references/verifier.md, SKILL.md |

### Etapa 0 — — · sequential

| Passo | Critérios | Por | O que foi entregue |
|---|---|---|---|
| ✅ T11.1 guard.mjs scope: nomes não-ASCII (-z / core.quotePath=false), prefixo com front… | D33 | subagent | 2026-12-03 19:58 — scope com -z e core.quotePath=false (nomes acentuados), prefixo com fronteira de diretório, pré-existente apagado conta · files: scripts/guard.mjs, tests/followup_scope_check.test.mjs |
| ✅ T11.2 stop hook: rodada aberta = openRound (regular, recente); parseDone sem after: d… | D37 | subagent | 2026-12-03 19:59 — stop hook usa openRound (regular, < 3h) para rodada aberta; parseDone sem after: duplicado (after de critério só D…, case-insensitive); after: de passo movido para parsePlan; fixture de followup_stop_idle com started atual (a regra nova acertadamente rejeita 2026-11-15) · files: scripts/state.mjs, scripts/stop-hook.mjs, tests/followup_round6.test.mjs |
| ✅ T11.3 record flip com hash atual; spawnedFor minuto anterior; verifier.md fiel (D38) | D38 | subagent | 2026-12-03 19:58 — record só volta [!]→[x] com evidência do hash atual; spawnedFor aceita spawn do minuto anterior; verifier.md fiel; fixture de followup_record_flip usa hash real · files: references/verifier.md, scripts/plan.mjs, scripts/verification.mjs, tests/followup_round6b.test.mjs |

### Arquivos alterados desde o gate (git)

127 arquivo(s) · +10592 / −88

- `A` .agents/skills/smart-code-review/.gitignore (+3/−0)
- `A` .agents/skills/smart-code-review/README.md (+254/−0)
- `A` .agents/skills/smart-code-review/references/config-guide.md (+372/−0)
- `A` .agents/skills/smart-code-review/references/hooks-guide.md (+60/−0)
- `A` .agents/skills/smart-code-review/references/init-workflow.md (+70/−0)
- `A` .agents/skills/smart-code-review/references/lens-a11y.md (+79/−0)
- `A` .agents/skills/smart-code-review/references/lens-architecture.md (+49/−0)
- `A` .agents/skills/smart-code-review/references/lens-correctness.md (+62/−0)
- `A` .agents/skills/smart-code-review/references/lens-data.md (+83/−0)
- `A` .agents/skills/smart-code-review/references/lens-design-patterns.md (+65/−0)
- `A` .agents/skills/smart-code-review/references/lens-performance.md (+60/−0)
- `A` .agents/skills/smart-code-review/references/lens-security.md (+135/−0)
- `A` .agents/skills/smart-code-review/references/memory-guide.md (+219/−0)
- `A` .agents/skills/smart-code-review/references/migration-guide.md (+241/−0)
- `A` .agents/skills/smart-code-review/references/output-format.md (+237/−0)
- `A` .agents/skills/smart-code-review/references/review-system.md (+157/−0)
- `A` .agents/skills/smart-code-review/references/tools-guide.md (+378/−0)
- `A` .agents/skills/smart-code-review/scripts/detect-surface.sh (+175/−0)
- `A` .agents/skills/smart-code-review/scripts/discover-skills.sh (+124/−0)
- `A` .agents/skills/smart-code-review/scripts/init.sh (+249/−0)
- `A` .agents/skills/smart-code-review/scripts/install-hooks.sh (+95/−0)
- `A` .agents/skills/smart-code-review/scripts/load-config.sh (+102/−0)
- `A` .agents/skills/smart-code-review/scripts/manage-memory.sh (+320/−0)
- `A` .agents/skills/smart-code-review/scripts/read-memory.sh (+55/−0)
- `A` .agents/skills/smart-code-review/scripts/run-hook.sh (+83/−0)
- `A` .agents/skills/smart-code-review/scripts/run-linters.sh (+267/−0)
- `A` .agents/skills/smart-code-review/scripts/run-tests.sh (+154/−0)
- `A` .agents/skills/smart-code-review/scripts/write-memory.sh (+12/−0)
- `A` .agents/skills/smart-code-review/SKILL.md (+379/−0)
- `A` .agents/skills/smart-plan-review/README.md (+172/−0)
- `A` .agents/skills/smart-plan-review/references/config-guide.md (+118/−0)
- `A` .agents/skills/smart-plan-review/references/hooks-guide.md (+60/−0)
- `A` .agents/skills/smart-plan-review/references/init-workflow.md (+78/−0)
- `A` .agents/skills/smart-plan-review/references/lens-architecture.md (+44/−0)
- `A` .agents/skills/smart-plan-review/references/lens-data-ops.md (+62/−0)
- `A` .agents/skills/smart-plan-review/references/lens-design-patterns.md (+78/−0)
- `A` .agents/skills/smart-plan-review/references/lens-frontend.md (+80/−0)
- `A` .agents/skills/smart-plan-review/references/lens-product.md (+62/−0)
- `A` .agents/skills/smart-plan-review/references/lens-qa.md (+45/−0)
- `A` .agents/skills/smart-plan-review/references/lens-yagni.md (+66/−0)
- `A` .agents/skills/smart-plan-review/references/lenses.md (+129/−0)
- `A` .agents/skills/smart-plan-review/references/memory-guide.md (+81/−0)
- `A` .agents/skills/smart-plan-review/references/output-format.md (+91/−0)
- `A` .agents/skills/smart-plan-review/references/plan-system.md (+72/−0)
- `A` .agents/skills/smart-plan-review/references/report.md (+103/−0)
- `A` .agents/skills/smart-plan-review/scripts/detect-plan.sh (+161/−0)
- `A` .agents/skills/smart-plan-review/scripts/discover-skills.sh (+101/−0)
- `A` .agents/skills/smart-plan-review/scripts/init.sh (+216/−0)
- `A` .agents/skills/smart-plan-review/scripts/install-hooks.sh (+65/−0)
- `A` .agents/skills/smart-plan-review/scripts/load-config.sh (+76/−0)
- `A` .agents/skills/smart-plan-review/scripts/manage-memory.sh (+304/−0)
- `A` .agents/skills/smart-plan-review/scripts/read-memory.sh (+52/−0)
- `A` .agents/skills/smart-plan-review/scripts/run-hook.sh (+91/−0)
- `A` .agents/skills/smart-plan-review/scripts/verify-plan-evidence.sh (+224/−0)
- `A` .agents/skills/smart-plan-review/scripts/write-memory.sh (+11/−0)
- `A` .agents/skills/smart-plan-review/SKILL.md (+281/−0)
- `A` .ai/long-run-memory.md (+18/−0)
- `A` .ai/long-run.yml (+91/−0)
- `A` .ai/plan-memory.md (+11/−0)
- `A` .ai/plan-review.yml (+37/−0)
- `A` .ai/plan-rules.md (+8/−0)
- `A` .ai/review-memory.md (+11/−0)
- `A` .ai/review-rules.md (+8/−0)
- `A` .ai/review.yml (+60/−0)
- `A` .claude/commands/grill-me.md (+10/−0)
- `A` .claude/commands/long-run-dashboard.md (+10/−0)
- `A` .claude/commands/long-run-footprint.md (+10/−0)
- `A` .claude/commands/long-run.md (+10/−0)
- `A` .claude/skills/smart-code-review (+1/−0)
- `A` .claude/skills/smart-plan-review (+1/−0)
- `M` assets/templates/STATE.md (+1/−1)
- `M` docs/commands.md (+2/−1)
- `M` docs/how-it-works.md (+5/−2)
- `A` docs/specs/run-findings-dec.md (+143/−0)
- `M` references/budget-and-models.md (+3/−0)
- `M` references/environments.md (+2/−1)
- `M` references/follow-up.md (+2/−0)
- `M` references/parallel.md (+1/−1)
- `M` references/state-files.md (+21/−4)
- `M` references/verifier.md (+8/−1)
- … 47 mais

<!-- The runbook: the exact commands used during verification, one ### per step (the dashboard makes each a card
with a copy button): prerequisites, install, environment (never real secrets), database, start (ports), open it
(URLs, demo accounts from the seed), run the tests. Drop the steps this result does not need. -->

## How to run it

### Install
```bash
# nada a instalar: Node 18+ sem dependências
node --version
```

### Run the tests
```bash
node --test tests/*.test.mjs   # 523 pass
```

### Checar os critérios desta run
```bash
node scripts/verify.mjs .longrun/run-findings-dec --lint
node scripts/verify.mjs .longrun/run-findings-dec
```

## Criteria

| # | Criterion | Status | Evidence |
|---|---|---|---|
| D1 | (R1) — content check: `docs/specs/run-findings-dec.md` existe e tem uma seção por item 1–9 com problema observado (com … | ✅ | `test -s docs/specs/run-findings-dec.md && for i in 1 2 3 4 5 6 7 8 9;…` exit 0 (0s) · verifier: PASSED (carried from round 3) |
| D2 | (R2) — `NOME=valor` na seção `## Environment` do SPEC.md chega a todo comando do verify.mjs (valor com `$(…)` e aspas i… | ✅ | `node --test tests/verify_env.test.mjs` exit 0 (0.2s) · verifier: PASSED (round 7) |
| D3 | (R3) — comando que sai 0 sem executar teste (pytest "no tests ran" / todos skipped, vitest "No test files found", jest … | ✅ | `node --test tests/verify_empty.test.mjs` exit 0 (0.2s) · verifier: PASSED (round 7) |
| D4 | (R4) — `verify.mjs --lint` marca BROKEN um comando com erro de sintaxe (`bash -n`) e WEAK um `$#` (e os outros parâmetr… | ✅ | `node --test tests/verify_lint_shell.test.mjs` exit 0 (0.2s) · verifier: PASSED (round 7) |
| D5 | (R12) — `\| repeat: 3` roda o comando 3 vezes; passa só com 3/3; o registro e a saída dizem "2/3 runs passed" quando uma… | ✅ | `node --test tests/verify_repeat.test.mjs` exit 0 (0.3s) · verifier: PASSED (round 7) |
| D6 | (R5) — após "follow-up N — reopened" no LOG, `budgetLines` conta só as rodadas regulares posteriores contra max_rounds … | ✅ | `node --test tests/round_limit_followup.test.mjs` exit 0 (0.2s) · verifier: PASSED (round 7) |
| D7 | (R14) — arquivos alterados sob o state dir, `.agents/skills/` `.claude/skills/` `.codex/skills/` `.gemini/skills/`, `te… | ✅ | `node --test tests/verification_delta.test.mjs` exit 0 (0.4s) · verifier: PASSED (round 7) |
| D8 | (R8) — `verify.mjs --verifier` não escreve entrada no LOG; `verification.mjs record` põe na entrada da rodada um resumo… | ✅ | `node --test tests/verifier_log.test.mjs` exit 0 (0.4s) · verifier: PASSED (round 7) |
| D9 | (R8) — `guard.mjs ack <dir> <id1> <id2> …` e `guard.mjs ack <dir> --all-protected` reconhecem vários achados com UMA en… | ✅ | `node --test tests/guard_ack_batch.test.mjs` exit 0 (1.9s) · verifier: PASSED (round 7) |
| D10 | (R8, R9, R14) — spawn hook: (a) não registra spawn quando um registro dos últimos minutos já cita os mesmos passos (inc… | ✅ | `node --test tests/spawn_hook_more.test.mjs` exit 0 (0.2s) · verifier: PASSED (carried from round 2) |
| D11 | (R8) — "context handoff skipped" com o mesmo motivo é registrado uma vez por run; repetições só aparecem no console | ✅ | `node --test tests/handoff_once.test.mjs` exit 0 (0.4s) · verifier: PASSED (round 7) |
| D12 | (R11) — `changedFiles` (e assim REPORT / `plan.mjs report`) exclui `.agents/skills/`, `.claude/skills/`, `.codex/skills… | ✅ | `node --test tests/changed_files_skills.test.mjs` exit 0 (0.2s) · verifier: PASSED (round 7) |
| D13 | (R7, R13) — REPORT lista sob um aviso os critérios que nenhuma rodada independente julgou; `stop_reason: user` aparece … | ✅ | `node --test tests/report_unjudged_user_pause.test.mjs` exit 0 (0.3s) · verifier: PASSED (round 7) |
| D14 | (R10) — `usage.mjs --check`: um aviso cujos ids são subconjunto de um já mostrado não é repetido por inteiro; `planWarn… | ✅ | `node --test tests/plan_warnings_dedupe.test.mjs` exit 0 (0.2s) · verifier: PASSED (carried from round 2) |
| D15 | (R6) — com só o Stop hook instalado (escopo do projeto), `new-run.sh` instala os hooks que faltam e registra no LOG; se… | ✅ | `node --test tests/hooks_reinstall.test.mjs` exit 0 (3.2s) · verifier: PASSED (carried from round 2) |
| D16 | (R15) — references/ e docs/ descrevem cada comportamento novo: `## Environment` do SPEC, `repeat:`, `stop_reason: user`… | ✅ | `grep -q "repeat:" references/state-files.md && grep -q "stop_reason" …` exit 0 (0s) · verifier: PASSED (round 7) |
| D19 | (R16) — `weakCriterion` não dá WEAK para: "run" dentro de caminho (`run-findings-dec.md`), critério que diz "content ch… | ✅ | `node --test tests/lint_false_weak.test.mjs` exit 0 (0.1s) · verifier: PASSED (round 7) |
| D20 | (provisional) (R5, R9, R14) — achados da rodada early 1: `status.mjs` e `summary.mjs` mostram a rodada contada desde o … | ✅ | `node --test tests/early_round_findings.test.mjs` exit 0 (0.3s) · verifier: PASSED (round 7) |
| D21 | (provisional) (R14) — `verification.mjs record --early` cobra só os critérios que estavam no escopo quando a rodada abr… | ✅ | `node --test tests/early_scope_frozen.test.mjs` exit 0 (0.2s) · verifier: PASSED (round 7) |
| D22 | (provisional) (R3) — code review [blocking]: `emptyRun` só reconhece a linha de resumo real de cada runner (ancorada), … | ✅ | `node --test tests/review_empty_run.test.mjs` exit 0 (0.3s) · verifier: PASSED (round 7) |
| D23 | (provisional) (R2, R4) — code review [high]: linha do `## Environment` com valor que não é uma palavra de shell (texto … | ✅ | `node --test tests/review_spec_env.test.mjs` exit 0 (0.5s) · verifier: PASSED (round 7) |
| D24 | (provisional) (R12) — code review [high]: `\| repeat: N` entra no fingerprint do critério quando presente (sem mudar o h… | ✅ | `node --test tests/review_repeat_hash.test.mjs` exit 0 (0.2s) · verifier: PASSED (round 7) |
| D25 | (provisional) (R9, R8, R14) — code review [high/medium]: auto-start do spawn hook não acontece com o post_plan pendente… | ✅ | `node --test tests/review_spawn_hook.test.mjs` exit 0 (0.2s) · verifier: PASSED (round 7) |
| D26 | (provisional) (R4, R8) — code review [medium]: "broken command" só quando o erro vem do shell externo (`sh: …`/`/bin/sh… | ✅ | `node --test tests/review_broken_verifier.test.mjs` exit 0 (0.4s) · verifier: PASSED (round 7) |
| D27 | (provisional) (R15) — content check: docs corrigidas onde o review achou divergência do código (references/follow-up.md… | ✅ | `! grep -n "REPORT.md.*run total\\|run total.*REPORT" references/follow…` exit 0 (0s) · verifier: PASSED (round 7) |
| D28 | (provisional) (R3, R4) — achados medium da rodada 2: `broken_in: "SPEC.md Environment"` só quando o prefixo sozinho fal… | ✅ | `node --test tests/review_round2.test.mjs && ! grep -n "bash -n" docs/…` exit 0 (0.3s) · verifier: PASSED (round 7) |
| D29 | (provisional) (R17) — stop hook deixa o turno terminar quando todo passo em andamento é de subagente e nada está pronto… | ✅ | `node --test tests/followup_stop_idle.test.mjs` exit 0 (0.6s) · verifier: PASSED (round 7) |
| D30 | (provisional) (R18) — `after: T8.1, T8.2` num passo do PLAN.md tira esse passo do "ready now" até T8.1 e T8.2 estarem [… | ✅ | `node --test tests/followup_ready_after.test.mjs` exit 0 (0.2s) · verifier: PASSED (round 7) |
| D31 | (provisional) (R19) — `record` de uma rodada que aprova um critério `[!]` com evidência passando marca `[x]`; com evidê… | ✅ | `node --test tests/followup_record_flip.test.mjs` exit 0 (0.2s) · verifier: PASSED (round 7) |
| D32 | (provisional) (R20) — passo `by: subagent` com spawn registrado no LOG fechado em segundos não gera o aviso de passo rá… | ✅ | `node --test tests/followup_fast_warning.test.mjs` exit 0 (0.6s) · verifier: PASSED (round 7) |
| D33 | (provisional) (R21) — `guard.mjs scope` ignora arquivo não rastreado que já existia no selo e não mudou, pega um criado… | ✅ | `node --test tests/followup_scope_check.test.mjs` exit 0 (2.9s) · verifier: PASSED (round 7) |
| D34 | (provisional) (R22) — sinceReopen sem ambiguidade de minuto; TOOLING em qualquer profundidade (`packages/a/coverage/x` … | ✅ | `node --test tests/followup_verification_lows.test.mjs` exit 0 (0.3s) · verifier: PASSED (round 7) |
| D35 | (provisional) (R22) — repeat com timeout total e duration_s real; shellPitfalls sem `$?`/`$$`/`$!`; emptyRun reconhece … | ✅ | `node --test tests/followup_verify_lows.test.mjs tests/review_spec_env…` exit 0 (3.1s) · verifier: PASSED (round 7) |
| D36 | (provisional) (R21, R15) — content check: docs descrevem `guard.mjs scope` (e o critério de escopo recomendado no SKILL… | ✅ | `grep -q "guard.mjs scope" SKILL.md && grep -rq "guard.mjs scope" refe…` exit 0 (0.1s) · verifier: PASSED (round 7) |
| D37 | (provisional) (R17) — achados da rodada 6: o stop hook só considera rodada aberta uma rodada regular recente (mesma reg… | ✅ | `node --test tests/followup_round6.test.mjs` exit 0 (0.6s) · verifier: PASSED (round 7) |
| D38 | (provisional) (R19, R20) — achados low da rodada 6: record só volta [!]→[x] com evidência do hash atual do critério; `s… | ✅ | `node --test tests/followup_round6b.test.mjs` exit 0 (0.3s) · verifier: PASSED (round 7) |
| D17 | suíte inteira passa (inclui o limite de tamanho do SKILL.md) | ✅ | `node --test tests/*.test.mjs` exit 0 (25.8s) · verifier: PASSED (carried from round 2) |
| D18 | nenhum arquivo fora do escopo (scripts/, tests/, references/, docs/, SKILL.md, assets/templates/) mudou sem entrada no … | ✅ | `test -z "$(git status --porcelain \| grep -vE '^.. (scripts/\|tests/\|re…` exit 0 (0s) · verifier: PASSED (carried from round 2) |

## Evidence

- no screenshot, recording or e2e report was recorded (`evidence.mjs attach`)

## Deviations and disputed criteria

- none

## Verification rounds

- round 1 (early) · 2026-12-03 19:15 · verifier (claude-opus-5-5) · subagent claude ae18fe24: PARTIAL — verification/round-1.md
- round 2 · 2026-12-03 19:34 · verifier (claude-opus-5-5) · subagent claude a986fad2: APPROVED — verification/round-2.md
- round 3 · 2026-12-03 19:37 · verifier (claude-opus-5-5) · subagent claude a5967414: REJECTED (D23) — verification/round-3.md
- round 4 · 2026-12-03 19:40 · verifier (claude-opus-5-5) · subagent claude a3071aab: REJECTED (D28) — verification/round-4.md
- round 5 · 2026-12-03 19:44 · verifier (claude-opus-5-5) · subagent claude a22b2671: APPROVED — verification/round-5.md
- round 6 · 2026-12-03 19:57 · verifier (claude-opus-5-5) · subagent claude a5f33916: REJECTED (D33) — verification/round-6.md
- round 7 · 2026-12-03 20:02 · verifier (claude-opus-5-5) · subagent claude ad5e630d: APPROVED — verification/round-7.md

## Integrity

- **Contract sealed:** 2026-12-03 19:09 (gate: approved) · baseline git 664613ab
- **Findings:** none — request and approved criteria unchanged, no pre-existing test changed, no skip marker added
- **Note:** criteria added after the gate: D20, D21, D22, D23, D24, D25, D26, D27, D28, D29, D30, D31, D32, D33, D34, D35, D36, D37, D38

| Criterion | Command run by verify.mjs | Exit | When |
|---|---|---|---|
| D1 | `test -s docs/specs/run-findings-dec.md && for i in 1 2 3 4 5 6 7 8 9; do grep -q` | 0 | 2026-12-03 19:59 |
| D2 | `node --test tests/verify_env.test.mjs` | 0 | 2026-12-03 20:00 |
| D6 | `node --test tests/round_limit_followup.test.mjs` | 0 | 2026-12-03 20:00 |
| D10 | `node --test tests/spawn_hook_more.test.mjs` | 0 | 2026-12-03 19:59 |
| D13 | `node --test tests/report_unjudged_user_pause.test.mjs` | 0 | 2026-12-03 20:00 |
| D14 | `node --test tests/plan_warnings_dedupe.test.mjs` | 0 | 2026-12-03 19:59 |
| D3 | `node --test tests/verify_empty.test.mjs` | 0 | 2026-12-03 20:00 |
| D7 | `node --test tests/verification_delta.test.mjs` | 0 | 2026-12-03 20:00 |
| D15 | `node --test tests/hooks_reinstall.test.mjs` | 0 | 2026-12-03 19:59 |
| D11 | `node --test tests/handoff_once.test.mjs` | 0 | 2026-12-03 20:00 |
| D4 | `node --test tests/verify_lint_shell.test.mjs` | 0 | 2026-12-03 20:00 |
| D9 | `node --test tests/guard_ack_batch.test.mjs` | 0 | 2026-12-03 20:00 |
| D12 | `node --test tests/changed_files_skills.test.mjs` | 0 | 2026-12-03 20:00 |
| D5 | `node --test tests/verify_repeat.test.mjs` | 0 | 2026-12-03 20:00 |
| D20 | `node --test tests/early_round_findings.test.mjs` | 0 | 2026-12-03 20:00 |
| D8 | `node --test tests/verifier_log.test.mjs` | 0 | 2026-12-03 20:00 |
| D16 | `grep -q "repeat:" references/state-files.md && grep -q "stop_reason" references/` | 0 | 2026-12-03 20:00 |
| D21 | `node --test tests/early_scope_frozen.test.mjs` | 0 | 2026-12-03 20:00 |
| D19 | `node --test tests/lint_false_weak.test.mjs` | 0 | 2026-12-03 20:00 |
| D17 | `node --test tests/*.test.mjs` | 0 | 2026-12-03 19:59 |
| D18 | `test -z "$(git status --porcelain \| grep -vE '^.. (scripts/\|tests/\|references` | 0 | 2026-12-03 19:59 |
| D24 | `node --test tests/review_repeat_hash.test.mjs` | 0 | 2026-12-03 20:00 |
| D25 | `node --test tests/review_spawn_hook.test.mjs` | 0 | 2026-12-03 20:00 |
| D22 | `node --test tests/review_empty_run.test.mjs` | 0 | 2026-12-03 20:00 |
| D23 | `node --test tests/review_spec_env.test.mjs` | 0 | 2026-12-03 20:00 |
| D26 | `node --test tests/review_broken_verifier.test.mjs` | 0 | 2026-12-03 20:00 |
| D27 | `! grep -n "REPORT.md.*run total\\|run total.*REPORT" references/follow-up.md ref` | 0 | 2026-12-03 20:00 |
| D28 | `node --test tests/review_round2.test.mjs && ! grep -n "bash -n" docs/how-it-work` | 0 | 2026-12-03 20:00 |
| D30 | `node --test tests/followup_ready_after.test.mjs` | 0 | 2026-12-03 20:00 |
| D31 | `node --test tests/followup_record_flip.test.mjs` | 0 | 2026-12-03 20:00 |
| D32 | `node --test tests/followup_fast_warning.test.mjs` | 0 | 2026-12-03 20:00 |
| D33 | `node --test tests/followup_scope_check.test.mjs` | 0 | 2026-12-03 20:00 |
| D34 | `node --test tests/followup_verification_lows.test.mjs` | 0 | 2026-12-03 20:00 |
| D35 | `node --test tests/followup_verify_lows.test.mjs tests/review_spec_env.test.mjs` | 0 | 2026-12-03 20:00 |
| D29 | `node --test tests/followup_stop_idle.test.mjs` | 0 | 2026-12-03 20:00 |
| D36 | `grep -q "guard.mjs scope" SKILL.md && grep -rq "guard.mjs scope" references && n` | 0 | 2026-12-03 20:00 |
| D38 | `node --test tests/followup_round6b.test.mjs` | 0 | 2026-12-03 20:00 |
| D37 | `node --test tests/followup_round6.test.mjs` | 0 | 2026-12-03 20:00 |

## Usage

- **Active time:** 55m (wall clock 56m since start)
- **Tokens:** 3M (input + output + cache writes; cache reads 61.7M not counted)
- **Relative cost:** ≈ 11.5M input-token equivalents — 54% of it cache reads (weights: input 1, cache write 1.25, cache read 0.1, output 5; `usage.cost_weights`)
- **Context:** 64.2M read over 591 request(s). Carried in before any run work: main session 169.6k (fixed start 48.6k: system prompt, tools, MCP servers, skills, 121k of it conversation from before the run); subagents ~31k each — re-read by every request, 66% of all context read (what it is and how to turn off what the project does not use: `footprint.mjs`)
- **Main session vs subagents:** 532.8k / 2.4M (43 subagent(s))
- **Budget:** active 55m/4h00 (23%) · tokens 3M/10M (30%) — OK
- **Source:** Claude Code transcripts, 1 session(s), 44 file(s)

| Phase | Active | Tokens |
|---|---|---|
| contract | 4m | 69.7k |
| execution | 11m | 1.3M |
| verification | 33m | 1.2M |
| rework | 2m | 237.1k |
| report | 4m | 201k |

| Model | Input | Output | Cache writes | Cache reads | Tokens |
|---|---|---|---|---|---|
| claude-sonnet-5-5 | 530 | 186.2k | 1.5M | 10.8M | 1.7M |
| claude-opus-5-5 | 708 | 250.6k | 1.1M | 50.9M | 1.3M |

| Subagent | Type | Model | Tokens | Duration |
|---|---|---|---|---|
| verifier — round 2 (final, all criteria) | general-purpose | claude-opus-5-5 | 156.4k | 3m |
| [complex] smart-code-review of run diff (post_verification) | general-purpose | claude-opus-5-5 | 141.5k | 4m |
| verifier — round 6 (follow-up 1) | general-purpose | claude-opus-5-5 | 127.3k | 4m |
| verifier — early round 1 (D1 D2 D6 D10 D13 D14) | general-purpose | claude-opus-5-5 | 96.5k | 1m |
| verifier — round 7 (follow-up 1) | general-purpose | claude-opus-5-5 | 86.7k | 1m |
| T8.1 [implement] verify.mjs review fixes | general-purpose | claude-sonnet-5-5 | 82k | 2m |
| T10.1 [implement] plan.mjs ready-after + fast warning | general-purpose | claude-sonnet-5-5 | 67.4k | 1m |
| verifier — round 4 (delta) | general-purpose | claude-opus-5-5 | 60.2k | 1m |
| verifier — round 3 (delta) | general-purpose | claude-opus-5-5 | 59.9k | 1m |
| T10.2 [implement] verification.mjs flip + lows | general-purpose | claude-sonnet-5-5 | 56.1k | 56s |
| T10.5 [implement] stop hook idle + parse fixes | general-purpose | claude-sonnet-5-5 | 55.8k | 1m |
| T5.2 [implement] docs for new behaviours | general-purpose | claude-sonnet-5-5 | 55.4k | 50s |
| T1.4 [implement] spawn hook dedupe/autostart | general-purpose | claude-sonnet-5-5 | 55.3k | 1m |
| T2.2 [implement] report unjudged + user pause | general-purpose | claude-sonnet-5-5 | 53k | 1m |
| T3.3 [implement] guard ack batch | general-purpose | claude-sonnet-5-5 | 51.9k | 1m |
| T8.3 [implement] spawn hook review fixes | general-purpose | claude-sonnet-5-5 | 51.6k | 1m |
| T2.4 [implement] new-run completes hooks | general-purpose | claude-sonnet-5-5 | 51.3k | 1m |
| T5.1 [implement] verifier verify runs summarized | general-purpose | claude-sonnet-5-5 | 50.8k | 47s |
| T1.1 [implement] spec run-findings-dec | general-purpose | claude-sonnet-5-5 | 49.5k | 29s |
| T10.3 [implement] guard.mjs scope check | general-purpose | claude-sonnet-5-5 | 49.4k | 52s |
| … 23 more | | | | |
