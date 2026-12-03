# run-findings-dec

## Goal
Corrigir no smart-long-run os atritos que as runs reais de 28/11–03/12 mostraram (itens 1–9 da análise), com uma spec em `docs/specs/` e implementação testada — executada pelo próprio smart-long-run para observar como a execução sai.

## Requirements
- R1 — Spec escrita em `docs/specs/` (padrão do repo: nossas specs, não docs/superpowers) cobrindo os itens 1–9: problema observado (com a run de origem), decisão e o que fica de fora.
- R2 — Ambiente de verify definido uma vez por run: linhas `NOME=valor` na seção `## Environment` do SPEC.md valem para todo comando de `verify.mjs`; o selo do contrato cobre essa seção (mudar depois do gate aparece no `guard.mjs check`).
- R3 — `verify.mjs` reprova um comando que saiu 0 mas não executou teste nenhum (zero testes ou todos pulados) para pytest, vitest, jest e `node --test`, dizendo o motivo.
- R4 — `verify.mjs --lint` pega antes do gate o erro de shell da run do gia: sintaxe inválida (`bash -n`) e parâmetro especial do shell (`$#`, `$?`, `$$`, `$!`, `$0`…`$9`, `$@`, `$*`, `$-`) dentro de aspas duplas. Um comando que sai 127 (não encontrado) ou 2 por erro de sintaxe do shell é apontado como comando quebrado, não como falha do trabalho.
- R5 — O limite de rodadas (`max_rounds`) conta as rodadas regulares desde a última reabertura (follow-up), não desde o início da run; a saída mostra também o total da run.
- R6 — Hooks complementares instalados sem pedir de novo: quando o stop hook já está instalado e faltam os companheiros (edit guard, spawn, UserPromptSubmit, SessionStart, inbox), `new-run.sh` reinstala com o mesmo escopo e registra isso.
- R7 — Follow-up não fecha sem que se veja o que ficou sem verificador: o REPORT destaca critérios que nenhuma rodada independente julgou.
- R8 — Menos ruído no LOG: (a) `guard.mjs ack` aceita vários ids / todos os `protected:` de uma vez com UMA entrada no LOG; (b) `verify.mjs --verifier` não escreve entrada por chamada — `verification.mjs record` resume as execuções do verificador na entrada da rodada; (c) o spawn hook não duplica um spawn já registrado à mão para o mesmo passo; (d) "context handoff skipped" com o mesmo motivo é registrado uma vez só.
- R9 — O spawn hook marca como iniciados (`by: subagent`) os passos pendentes do PLAN.md que o spawn cita (T2.1…), para o tempo do passo começar no spawn.
- R10 — Avisos de plano sem repetição: um aviso cujos ids são subconjunto de um já mostrado não volta inteiro; globs de teste (`tests/**`, `**/__tests__/**`, `*.test.*`, `*.spec.*`) não geram o aviso de "guarda-chuva" de files:, e vários guarda-chuvas viram uma linha só.
- R11 — Arquivos alterados (REPORT / `plan.mjs report`) excluem diretórios de skill vendorizada (`.agents/skills/`, `.claude/skills/`, `.codex/skills/`, `.gemini/skills/`) além do state dir.
- R12 — Critério instável: `| repeat: N` roda o comando N vezes; passa só se todas passarem; o registro diz quantas passaram.
- R13 — `stop_reason: user` é um valor válido (pausa pedida pelo usuário): status, MCP e REPORT dizem "pausado pelo usuário" em vez de "limite".
- R14 — Rodadas delta mais frequentes: arquivos alterados sob o state dir, diretórios de skill vendorizada e saídas de teste (`test-results/`, `coverage/`, `playwright-report/`) não tornam a rodada "full"; o spawn hook registra quando um segundo verificador é lançado com uma rodada já aberta.
- R16 — Menos falsos WEAK no `verify --lint` (achado nesta própria run): "run" dentro de um nome de arquivo/caminho não conta como comportamento; um critério que se declara "content check" não recebe o aviso de inspeção; "repete"/"N vezes" que descreve a feature (texto entre crases, ou `repeat:` no critério) não pede o comando duplicado.
- R15 — Documentação (references/ e docs/) atualizada para cada comportamento novo; nada quebrado (suíte inteira verde, incluindo o teste de tamanho do SKILL.md).

## Out of scope
- Atualizar a cópia instalada da skill (`~/.agents/skills/smart-long-run`) — a run usa a instalada como executor; trocar o motor no meio da run invalidaria o experimento.
- Rastrear/matar processos em background automaticamente (item 8, terceira parte): exigiria inventário de processos por run; fica como ideia.
- Mudar o protocolo do verificador independente (prompt, modelo) além do escopo delta.
- Publicar release / bump de versão.

## Assumptions
- O "env por run" fica na seção `## Environment` do SPEC.md, que o template já descreve como "variables the verify methods use, defined once" (decisão de design minha).
- "draft preencher how/check": o `check` já vem preenchido do verify do DONE.md; o que falta é o aviso não se repetir — tratado em R10.
- Cada requisito vira testes em `tests/` no padrão `node:test` existente.

## Context and constraints
Node 18+ sem dependências; testes `node --test tests/*.test.mjs` (baseline: 367 pass, ~19 s). Specs em `docs/specs/`. Sem `Co-Authored-By` em commits. SKILL.md tem limite de tamanho (tests/skill_size.test.mjs).

## Environment
<!-- nenhum: os comandos são autocontidos -->

## Out-of-scope ideas
- `plan.mjs done` avisa "closed 47s after its start" mesmo quando um subagente confirmado fez o passo rápido (T1.1 desta run).
- Code review [low]: `sinceReopen` tem precisão de minuto (rodada no mesmo minuto antes do reopen conta para o follow-up) e depende do título exato "follow-up N — reopened"; `repeat` dá o timeout inteiro a cada execução e soma `duration_s` (infla `heavy()`); `shellPitfalls` marca usos intencionais como `"exit=$?"`/`"/tmp/x.$$"`; `TOOLING` só exclui `coverage/`/`test-results/` na raiz (não em `packages/*/`); `--all-protected` roda `check(d)` duas vezes.
- Rastrear e parar processos em background por run (item 8, terceira parte).
- Stop hook força continuação enquanto só há passos de subagentes em andamento (nada a fazer na sessão principal além de esperar): gasta turnos; e o "ready now: T8.4" ignora o `after:` com ids de passo escrito no PLAN.md (só o `after:` de critérios do DONE.md conta).
- `verification.mjs record` marca [!] quem falhou mas não volta para [x] um critério reprovado antes que a rodada seguinte aprovou (fica manual).
