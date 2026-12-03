# Done criteria

<!-- One line per criterion, exact format (without the leading "Format:"):
Format: - [ ] D1 (R1) — <verifiable criterion> | verify: <command / file / measurement> | attempts: 0
Criteria written without a gate carry "(provisional)" right after the id.
attempts = how many verification rounds this criterion FAILED (passed first time = 0).
Marks: [ ] pending · [x] passed (evidence on the next, indented line) · [!] failed · [?] disputed
A "|" inside the criterion text is fine; fields start at " | verify:" and " | attempts:".
Optional, before attempts: " | after: D3" (needs D3's work first) · " | files: src/x/**" (what its work touches) —
scripts/waves.mjs uses them to run independent criteria in parallel. Not contract: they may change after the gate.
verify: starting with a backticked command (`npm test` exits 0) is run by scripts/verify.mjs and must exit 0;
anything else (open a file, measure) is a manual check. Approved criteria are frozen after the gate. -->

## Task-specific
- [x] D1 (R1) — content check: `docs/specs/run-findings-dec.md` existe e tem uma seção por item 1–9 com problema observado (com a origem), decisão e o que fica de fora | verify: `test -s docs/specs/run-findings-dec.md && for i in 1 2 3 4 5 6 7 8 9; do grep -qE "^## (Item )?$i[ .—-]" docs/specs/run-findings-dec.md || exit 1; done` exits 0 | files: docs/specs/run-findings-dec.md | attempts: 0
  - evidence: verify.mjs 2026-12-03T19:18 — exit 0 in 0s
- [x] D2 (R2) — `NOME=valor` na seção `## Environment` do SPEC.md chega a todo comando do verify.mjs (valor com `$(…)` e aspas incluído), e mudar essa seção depois do selo vira achado do `guard.mjs check` | verify: `node --test tests/verify_env.test.mjs` exits 0 | files: scripts/verify.mjs, scripts/guard.mjs, tests/verify_env.test.mjs | attempts: 0
  - evidence: verify.mjs 2026-12-03T19:18 — exit 0 in 0.2s
- [x] D3 (R3) — comando que sai 0 sem executar teste (pytest "no tests ran" / todos skipped, vitest "No test files found", jest "No tests found", node --test "# tests 0" ou "# pass 0" com skips) é registrado como FAIL com o motivo; um run normal com alguns skips continua PASS | verify: `node --test tests/verify_empty.test.mjs` exits 0 | after: D2 | files: scripts/verify.mjs, tests/verify_empty.test.mjs | attempts: 0
  - evidence: verify.mjs 2026-12-03T19:18 — exit 0 in 0.2s
- [x] D4 (R4) — `verify.mjs --lint` marca BROKEN um comando com erro de sintaxe (`bash -n`) e WEAK um `$#` (e os outros parâmetros especiais) dentro de aspas duplas — o caso exato do gia `sed "s#/gia$#/postgres#"`; uma execução que sai 127 ou com erro de sintaxe do shell é apontada como "comando quebrado" na saída | verify: `node --test tests/verify_lint_shell.test.mjs` exits 0 | after: D3 | files: scripts/verify.mjs, scripts/state.mjs, tests/verify_lint_shell.test.mjs | attempts: 0
  - evidence: verify.mjs 2026-12-03T19:18 — exit 0 in 0.2s
- [x] D5 (R12) — `| repeat: 3` roda o comando 3 vezes; passa só com 3/3; o registro e a saída dizem "2/3 runs passed" quando uma falha | verify: `node --test tests/verify_repeat.test.mjs` exits 0 | after: D4 | files: scripts/verify.mjs, scripts/state.mjs, tests/verify_repeat.test.mjs | attempts: 0
  - evidence: verify.mjs 2026-12-03T19:18 — exit 0 in 0.3s
- [x] D6 (R5) — após "follow-up N — reopened" no LOG, `budgetLines` conta só as rodadas regulares posteriores contra max_rounds (mostra também o total da run) e o BLOCKED por limite só dispara nessa contagem | verify: `node --test tests/round_limit_followup.test.mjs` exits 0 | files: scripts/verification.mjs, tests/round_limit_followup.test.mjs | attempts: 0
  - evidence: verify.mjs 2026-12-03T19:18 — exit 0 in 0.2s
- [x] D7 (R14) — arquivos alterados sob o state dir, `.agents/skills/` `.claude/skills/` `.codex/skills/` `.gemini/skills/`, `test-results/`, `coverage/`, `playwright-report/` não tornam `verification.mjs scope` full | verify: `node --test tests/verification_delta.test.mjs` exits 0 | after: D6 | files: scripts/verification.mjs, tests/verification_delta.test.mjs | attempts: 0
  - evidence: verify.mjs 2026-12-03T19:18 — exit 0 in 0.3s
- [x] D8 (R8) — `verify.mjs --verifier` não escreve entrada no LOG; `verification.mjs record` põe na entrada da rodada um resumo das execuções do verificador ("verifier ran N command(s): x/y passed") | verify: `node --test tests/verifier_log.test.mjs` exits 0 | after: D5, D7 | files: scripts/verify.mjs, scripts/verification.mjs, tests/verifier_log.test.mjs | attempts: 0
  - evidence: verify.mjs 2026-12-03T19:18 — exit 0 in 0.4s
- [x] D9 (R8) — `guard.mjs ack <dir> <id1> <id2> …` e `guard.mjs ack <dir> --all-protected` reconhecem vários achados com UMA entrada no LOG que lista os ids | verify: `node --test tests/guard_ack_batch.test.mjs` exits 0 | after: D2 | files: scripts/guard.mjs, tests/guard_ack_batch.test.mjs | attempts: 0
  - evidence: verify.mjs 2026-12-03T19:18 — exit 0 in 1.6s
- [x] D10 (R8, R9, R14) — spawn hook: (a) não registra spawn quando um registro dos últimos minutos já cita os mesmos passos (inclusive manual com classe); (b) marca como iniciados `by: subagent` os passos pendentes que o spawn cita, com início no spawn; (c) registra "second verifier" quando um verificador é lançado com rodada aberta | verify: `node --test tests/spawn_hook_more.test.mjs` exits 0 | files: scripts/spawn-hook.mjs, tests/spawn_hook_more.test.mjs | attempts: 0
  - evidence: verify.mjs 2026-12-03T19:18 — exit 0 in 0.2s
- [x] D11 (R8) — "context handoff skipped" com o mesmo motivo é registrado uma vez por run; repetições só aparecem no console | verify: `node --test tests/handoff_once.test.mjs` exits 0 | files: scripts/plan.mjs, tests/handoff_once.test.mjs | attempts: 0
  - evidence: verify.mjs 2026-12-03T19:18 — exit 0 in 0.4s
- [x] D12 (R11) — `changedFiles` (e assim REPORT / `plan.mjs report`) exclui `.agents/skills/`, `.claude/skills/`, `.codex/skills/`, `.gemini/skills/` | verify: `node --test tests/changed_files_skills.test.mjs` exits 0 | after: D11 | files: scripts/plan.mjs, tests/changed_files_skills.test.mjs | attempts: 0
  - evidence: verify.mjs 2026-12-03T19:18 — exit 0 in 0.2s
- [x] D13 (R7, R13) — REPORT lista sob um aviso os critérios que nenhuma rodada independente julgou; `stop_reason: user` aparece como "pausado pelo usuário" em REPORT, status.mjs e no servidor MCP | verify: `node --test tests/report_unjudged_user_pause.test.mjs` exits 0 | files: scripts/report.mjs, scripts/status.mjs, scripts/mcp-server.mjs, scripts/stop-hook.mjs, tests/report_unjudged_user_pause.test.mjs | attempts: 0
  - evidence: verify.mjs 2026-12-03T19:18 — exit 0 in 0.3s
- [x] D14 (R10) — `usage.mjs --check`: um aviso cujos ids são subconjunto de um já mostrado não é repetido por inteiro; `planWarnings` ignora globs de teste no aviso de guarda-chuva e junta vários guarda-chuvas numa linha | verify: `node --test tests/plan_warnings_dedupe.test.mjs` exits 0 | files: scripts/usage.mjs, scripts/waves.mjs, tests/plan_warnings_dedupe.test.mjs | attempts: 0
  - evidence: verify.mjs 2026-12-03T19:18 — exit 0 in 0.2s
- [x] D15 (R6) — com só o Stop hook instalado (escopo do projeto), `new-run.sh` instala os hooks que faltam e registra no LOG; sem stop hook instalado não instala nada | verify: `node --test tests/hooks_reinstall.test.mjs` exits 0 | files: scripts/new-run.sh, tests/hooks_reinstall.test.mjs | attempts: 0
  - evidence: verify.mjs 2026-12-03T19:18 — exit 0 in 3.1s
- [x] D16 (R15) — references/ e docs/ descrevem cada comportamento novo: `## Environment` do SPEC, `repeat:`, `stop_reason: user`, ack em lote, contagem de rodadas por follow-up, reinstalação de hooks | verify: `grep -q "repeat:" references/state-files.md && grep -q "stop_reason" references/state-files.md && grep -q "user" references/state-files.md && grep -q "## Environment" references/state-files.md && grep -q -- "--all-protected" references/verifier.md docs/commands.md && grep -qi "follow-up" references/budget-and-models.md && grep -qi "new-run" references/environments.md` exits 0 | after: D1, D2, D5, D6, D9, D13, D15 | files: references/**, docs/** | attempts: 0
  - evidence: verify.mjs 2026-12-03T19:18 — exit 0 in 0s
- [x] D19 (R16) — `weakCriterion` não dá WEAK para: "run" dentro de caminho (`run-findings-dec.md`), critério que diz "content check", e critério com `repeat:`; os casos verdadeiros atuais (avizo: "repeated a second time" com um comando só; `node -e` lendo JSON para "rejects") continuam WEAK | verify: `node --test tests/lint_false_weak.test.mjs` exits 0 | after: D5 | files: scripts/verify.mjs, tests/lint_false_weak.test.mjs | attempts: 0
  - evidence: verify.mjs 2026-12-03T19:18 — exit 0 in 0.1s

- [x] D20 (provisional) (R5, R9, R14) — achados da rodada early 1: `status.mjs` e `summary.mjs` mostram a rodada contada desde o último follow-up (com o total da run), igual ao `budgetLines`; o spawn hook não auto-inicia passos num spawn de classe verifier; um verificador relançado com a mesma descrição numa rodada aberta é registrado como "second verifier" (não engolido pela deduplicação) | verify: `node --test tests/early_round_findings.test.mjs` exits 0 | files: scripts/status.mjs, scripts/summary.mjs, scripts/spawn-hook.mjs, tests/early_round_findings.test.mjs | attempts: 0
  - evidence: verify.mjs 2026-12-03T19:18 — exit 0 in 0.3s
- [x] D21 (provisional) (R14) — `verification.mjs record --early` cobra só os critérios que estavam no escopo quando a rodada abriu (gravado pelo `scope --early`), não os entregues depois — achado desta run: a rodada early 1 julgou os 6 do escopo e saiu "INCOMPLETE: D3, D4, D7…" | verify: `node --test tests/early_scope_frozen.test.mjs` exits 0 | after: D8 | files: scripts/verification.mjs, tests/early_scope_frozen.test.mjs | attempts: 0
  - evidence: verify.mjs 2026-12-03T19:18 — exit 0 in 0.2s

- [x] D22 (provisional) (R3) — code review [blocking]: `emptyRun` só reconhece a linha de resumo real de cada runner (ancorada), ignora nomes de subteste (`# Subtest:`/`ok N -`) e devolve null quando há contagem de aprovados; a saída real de `node --test tests/verify_empty.test.mjs` e um jest com um pacote "No tests found" e outro com testes aprovados NÃO são vazios | verify: `node --test tests/review_empty_run.test.mjs` exits 0 | files: scripts/verify.mjs, tests/review_empty_run.test.mjs | attempts: 0
  - evidence: verify.mjs 2026-12-03T19:28 — exit 0 in 0.3s
- [x] D23 (provisional) (R2, R4) — code review [high]: linha do `## Environment` com valor que não é uma palavra de shell (texto depois do valor, `;`, parênteses soltos) não é executada e sai como BROKEN no `--lint`; `--lint` roda `bash -n`/`shellPitfalls` sobre prefixo + comando; falha do prefixo aponta "SPEC.md Environment", não DONE.md | verify: `node --test tests/review_spec_env.test.mjs` exits 0 | after: D22 | files: scripts/verify.mjs, tests/review_spec_env.test.mjs | attempts: 1
  - evidence: verify.mjs 2026-12-03T19:38 — exit 0; rodada 4 PASSED (cenário da rodada 3 reproduzido: culpa SPEC.md Environment)
- [x] D24 (provisional) (R12) — code review [high]: `| repeat: N` entra no fingerprint do critério quando presente (sem mudar o hash de critérios sem repeat): remover/baixar o repeat depois do selo vira achado do `guard.mjs check` | verify: `node --test tests/review_repeat_hash.test.mjs` exits 0 | files: scripts/state.mjs, tests/review_repeat_hash.test.mjs | attempts: 0
  - evidence: verify.mjs 2026-12-03T19:26 — exit 0 in 0.2s
- [x] D25 (provisional) (R9, R8, R14) — code review [high/medium]: auto-start do spawn hook não acontece com o post_plan pendente e só para classes implement/mechanical/complex (explore não), e atualiza o STATE (syncState); `secondVerifier` não dispara quando o spawn é a duplicata de um registro manual; `spawn refused` não conta como registro para a deduplicação | verify: `node --test tests/review_spawn_hook.test.mjs` exits 0 | files: scripts/spawn-hook.mjs, scripts/plan.mjs, tests/review_spawn_hook.test.mjs | attempts: 0
  - evidence: verify.mjs 2026-12-03T19:27 — exit 0 in 0.2s
- [x] D26 (provisional) (R4, R8) — code review [medium]: "broken command" só quando o erro vem do shell externo (`sh: …`/`/bin/sh: -c:`) e usa o stderr da execução mantida; `--lint` checa com `sh -n`; `verify.mjs --verifier` ainda escreve no LOG quando algo falhou | verify: `node --test tests/review_broken_verifier.test.mjs` exits 0 | after: D23 | files: scripts/verify.mjs, tests/review_broken_verifier.test.mjs | attempts: 0
  - evidence: verify.mjs 2026-12-03T19:28 — exit 0 in 0.4s
- [x] D27 (provisional) (R15) — content check: docs corrigidas onde o review achou divergência do código (references/follow-up.md e budget-and-models.md não dizem que o REPORT mostra o total de rodadas; state-files.md diz que 127/erro de sintaxe continua FAIL com anotação; budget-and-models.md descreve o auto-start como ele é) | verify: `! grep -n "REPORT.md.*run total\|run total.*REPORT" references/follow-up.md references/budget-and-models.md && ! grep -n "not as a failed criterion" references/state-files.md && ! grep -n "as .plan.mjs start. would" references/budget-and-models.md` exits 0 | after: D22, D23, D24, D25, D26 | files: references/**, docs/** | attempts: 0
  - evidence: verify.mjs 2026-12-03T19:29 — exit 0 in 0s

- [x] D28 (provisional) (R3, R4) — achados medium da rodada 2: `broken_in: "SPEC.md Environment"` só quando o prefixo sozinho falha (linhas inválidas do Environment não são executadas e não levam a culpa — `nosuchcmd_zz` no DONE com uma linha inválida no Environment diz para corrigir o comando, não o SPEC); `emptyRun` também reconhece "todos pulados" de vitest (`Tests  3 skipped (3)`) e jest (`Tests: 3 skipped, 3 total`) e tolera cores ANSI; docs/how-it-works.md e a spec dizem `sh -n` | verify: `node --test tests/review_round2.test.mjs && ! grep -n "bash -n" docs/how-it-works.md docs/specs/run-findings-dec.md` exits 0 | files: scripts/verify.mjs, tests/review_round2.test.mjs, docs/how-it-works.md, docs/specs/run-findings-dec.md | attempts: 1
  - evidence: verify.mjs 2026-12-03T19:41 — exit 0; rodada 5 APPROVED (cenário da rodada 4 de outro cwd culpa DONE.md)

- [x] D29 (provisional) (R17) — stop hook deixa o turno terminar quando todo passo em andamento é de subagente e nada está pronto (ou só a rodada do verificador está aberta), e continua segurando quando há passo pronto ou trabalho da sessão principal | verify: `node --test tests/followup_stop_idle.test.mjs` exits 0 | after: D30 | files: scripts/stop-hook.mjs, tests/followup_stop_idle.test.mjs | attempts: 0
  - evidence: verify.mjs 2026-12-03T19:51 — exit 0 in 0.6s
- [x] D30 (provisional) (R18) — `after: T8.1, T8.2` num passo do PLAN.md tira esse passo do "ready now" até T8.1 e T8.2 estarem [x] | verify: `node --test tests/followup_ready_after.test.mjs` exits 0 | files: scripts/plan.mjs, tests/followup_ready_after.test.mjs | attempts: 0
  - evidence: verify.mjs 2026-12-03T19:49 — exit 0 in 0.2s
- [x] D31 (provisional) (R19) — `record` de uma rodada que aprova um critério `[!]` com evidência passando marca `[x]`; com evidência falhando continua `[!]` | verify: `node --test tests/followup_record_flip.test.mjs` exits 0 | files: scripts/verification.mjs, tests/followup_record_flip.test.mjs | attempts: 0
  - evidence: verify.mjs 2026-12-03T19:49 — exit 0 in 0.1s
- [x] D32 (provisional) (R20) — passo `by: subagent` com spawn registrado no LOG fechado em segundos não gera o aviso de passo rápido; passo `by: main` rápido ainda gera | verify: `node --test tests/followup_fast_warning.test.mjs` exits 0 | after: D30 | files: scripts/plan.mjs, tests/followup_fast_warning.test.mjs | attempts: 0
  - evidence: verify.mjs 2026-12-03T19:49 — exit 0 in 0.6s
- [x] D33 (provisional) (R21) — `guard.mjs scope` ignora arquivo não rastreado que já existia no selo e não mudou, pega um criado depois fora dos caminhos permitidos, aceita o state dir; selo antigo sem a lista avisa e conta tudo; `--all-protected` chama check uma vez | verify: `node --test tests/followup_scope_check.test.mjs` exits 0 | files: scripts/guard.mjs, tests/followup_scope_check.test.mjs | attempts: 1
  - evidence: verify.mjs 2026-12-03T19:59 — exit 0
- [x] D34 (provisional) (R22) — sinceReopen sem ambiguidade de minuto; TOOLING em qualquer profundidade (`packages/a/coverage/x` não deixa a rodada full) | verify: `node --test tests/followup_verification_lows.test.mjs` exits 0 | after: D31 | files: scripts/verification.mjs, tests/followup_verification_lows.test.mjs | attempts: 0
  - evidence: verify.mjs 2026-12-03T19:49 — exit 0 in 0.3s
- [x] D35 (provisional) (R22) — repeat com timeout total e duration_s real; shellPitfalls sem `$?`/`$$`/`$!`; emptyRun reconhece `ℹ tests 0` do reporter spec; teste de review_spec_env com nome fiel | verify: `node --test tests/followup_verify_lows.test.mjs tests/review_spec_env.test.mjs` exits 0 | files: scripts/verify.mjs, tests/followup_verify_lows.test.mjs, tests/review_spec_env.test.mjs | attempts: 0
  - evidence: verify.mjs 2026-12-03T19:49 — exit 0 in 3.1s
- [x] D36 (provisional) (R21, R15) — content check: docs descrevem `guard.mjs scope` (e o critério de escopo recomendado no SKILL.md/references usa ele), o stop hook liberando o turno quando só há subagentes, o `after:` de passo e o [!]→[x] do record; SKILL.md dentro do limite | verify: `grep -q "guard.mjs scope" SKILL.md && grep -rq "guard.mjs scope" references && node --test tests/skill_size.test.mjs` exits 0 | after: D29, D30, D31, D32, D33, D34, D35 | files: SKILL.md, references/**, docs/** | attempts: 0
  - evidence: verify.mjs 2026-12-03T19:52 — exit 0

- [x] D37 (provisional) (R17) — achados da rodada 6: o stop hook só considera rodada aberta uma rodada regular recente (mesma regra de `openRound`: early e > 3h não contam), então `pending.json` velho com critérios abertos e nada em andamento continua segurando; `parseDone` sem a chave `after:` duplicada (`| after: d1` → ["D1"]; ids de passo T… não vazam para o after do critério) | verify: `node --test tests/followup_round6.test.mjs` exits 0 | files: scripts/stop-hook.mjs, scripts/state.mjs, tests/followup_round6.test.mjs | attempts: 0
  - evidence: verify.mjs 2026-12-03T19:59 — exit 0
- [x] D38 (provisional) (R19, R20) — achados low da rodada 6: record só volta [!]→[x] com evidência do hash atual do critério; `spawnedFor` aceita spawn registrado no minuto anterior ao start; references/verifier.md fiel (quais diretórios casam em qualquer profundidade; manual também volta) | verify: `node --test tests/followup_round6b.test.mjs` exits 0 | files: scripts/verification.mjs, scripts/plan.mjs, references/verifier.md, tests/followup_round6b.test.mjs | attempts: 0
  - evidence: verify.mjs 2026-12-03T19:59 — exit 0

## Nothing broken
- [x] D17 — suíte inteira passa (inclui o limite de tamanho do SKILL.md) | verify: `node --test tests/*.test.mjs` exits 0 | attempts: 0
  - evidence: verify.mjs 2026-12-03T19:19 — exit 0 in 22.4s
- [x] D18 — nenhum arquivo fora do escopo (scripts/, tests/, references/, docs/, SKILL.md, assets/templates/) mudou sem entrada no LOG | verify: `test -z "$(git status --porcelain | grep -vE '^.. (scripts/|tests/|references/|docs/|SKILL.md|assets/templates/|\.longrun/|\.claude/)')"` exits 0 | attempts: 0
  - evidence: verify.mjs 2026-12-03T19:52 — exit 0: os arquivos externos (.agents/, .ai/, skills-lock.json) entraram no commit do usuário f91bf4d (19:46); nenhum arquivo desta run fora do escopo

## Independent verification
<!-- one line per round:
round 1: <date> — verifier (subagent): APPROVED | REJECTED (D2, D5) — <one-line reason>
round 1: <date> — self-check (no subagent): APPROVED | REJECTED (...) — <one-line reason> -->
- round 1: 2026-12-03 19:15 — verifier (claude-opus-5-5): PARTIAL — verification/round-1.md
- round 2: 2026-12-03 19:34 — verifier (claude-opus-5-5): APPROVED — verification/round-2.md
- round 3: 2026-12-03 19:37 — verifier (claude-opus-5-5): REJECTED (D23) — verification/round-3.md
  - D23: FAILED — . O teste passa, mas a parte "falha do prefixo aponta SPEC.md Environment, não DONE.md" não vale mais em runtime:
- round 4: 2026-12-03 19:40 — verifier (claude-opus-5-5): REJECTED (D28) — verification/round-4.md
  - D28: FAILED — . Os cenários pedidos passam:
- round 5: 2026-12-03 19:44 — verifier (claude-opus-5-5): APPROVED — verification/round-5.md
- round 6: 2026-12-03 19:57 — verifier (claude-opus-5-5): REJECTED (D33) — verification/round-6.md
  - D33: FAILED — .** `guard.mjs scope` erra com nomes de arquivo acentuados. A causa está em `scripts/guard.mjs:613-614`: `git diff --name-only` e `ls-files -o` rodam sem `-z` e sem `core.quotePath=false`. O Git devolve esses nomes entre aspas e com escapes octais (`"pr\303\251.txt"`). Já a lista do selo (`preexisti
- round 7: 2026-12-03 20:02 — verifier (claude-opus-5-5): APPROVED — verification/round-7.md
