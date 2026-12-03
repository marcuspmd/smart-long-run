# Achados das runs de 28/11 a 03/12

Fonte: runs reais analisadas entre 2026-11-28 e 2026-12-03 (gia, cost-tracker, essenzza, game-kaggle, avizo). Cada seção abaixo traz o que foi observado (com a run de origem), a decisão (o que muda e em qual script) e o que fica de fora. Os itens 1 a 9 vêm da análise feita com o usuário; o item 10 foi achado durante a própria run que implementa esta spec.

Requisitos de referência: `.longrun/run-findings-dec/SPEC.md` (R1 a R16). Cada decisão cita os requisitos que a cobrem.

## 1 — Comandos de verify longos, frágeis e repetidos

**Observado**
- gia: `TEST_DATABASE_URL="$(grep … | sed "s#/gia$#/postgres#")"` repetido em 6 critérios.
- gia: `$#` dentro de aspas duplas foi expandido pelo shell, o comando quebrou e o contrato precisou de novo selo.
- gia: pytest rodado duas vezes só para checar se havia testes pulados.

**Decisão**
- R2 — Ambiente definido uma vez por run: linhas `NOME=valor` na seção `## Environment` do SPEC.md valem para todo comando do `verify.mjs`. O selo do contrato cobre essa seção; mudar depois do gate aparece no `guard.mjs check`.
- R3 — `verify.mjs` reprova o comando que saiu 0 sem executar teste nenhum (zero testes ou todos pulados), para pytest, vitest, jest e `node --test`, dizendo o motivo.
- R4 — `verify.mjs --lint` pega antes do gate o erro de shell: sintaxe inválida (`sh -n`) e parâmetro especial do shell dentro de aspas duplas. Saída 127 ou 2 por sintaxe é apontada como comando quebrado, não como falha do trabalho.

**Fora**
- Não há dry-run que execute os comandos antes do selo; a checagem é estática (`sh -n` e padrão de parâmetro especial).
- Não se tenta entender a semântica do comando (por exemplo, se o banco existe).

## 2 — Limite de rodadas acumula entre follow-ups

**Observado**
- cost-tracker: BLOCKED com 6/5 no follow-up 2; o usuário precisou subir o limite para 30.

**Decisão**
- R5 — `max_rounds` conta as rodadas regulares desde a última reabertura (follow-up), não desde o início da run. A saída mostra também o total da run.

**Fora**
- O freio real continua sendo a regra do critério que falha N vezes; ela não muda.
- Não há limite separado por follow-up configurável.

## 3 — Follow-ups escapam das garantias

**Observado**
- Follow-ups com D11 a D14 "provisional (no gate)".
- Follow-up fechado sem verificador independente.
- Código feito antes do attach.
- Hooks UserPromptSubmit e SessionStart ausentes (essenzza e outras).

**Decisão**
- R6 — Quando o stop hook já está instalado e faltam os companheiros (edit guard, spawn, UserPromptSubmit, SessionStart, inbox), `new-run.sh` reinstala com o mesmo escopo, sem perguntar de novo, e registra isso.
- R7 — O follow-up não fecha sem que se veja o que ficou sem verificador: o REPORT destaca os critérios que nenhuma rodada independente julgou.

**Fora**
- Não se bloqueia o fechamento do follow-up; o REPORT só torna a lacuna visível.
- Código feito antes do attach continua sem como ser provado depois.

## 4 — Ruído no LOG

**Observado**
- 29 entradas "integrity ack" seguidas.
- Verificador chamando `verify.mjs` por critério: 22 entradas.
- Spawn duplicado: um registrado à mão e outro pelo hook como "unclassified".
- "context handoff skipped" registrado em todo passo.

**Decisão**
- R8 — (a) `guard.mjs ack` aceita vários ids ou todos os `protected:` de uma vez, com UMA entrada no LOG. (b) `verify.mjs --verifier` não escreve entrada por chamada; `verification.mjs record` resume as execuções na entrada da rodada. (c) O spawn hook não duplica um spawn já registrado à mão para o mesmo passo. (d) "context handoff skipped" com o mesmo motivo é registrado uma vez só.

**Fora**
- O conteúdo dos acks (a justificativa) continua exigido; só o registro é agrupado.
- Entradas de falha do verify seguem sendo registradas.

## 5 — Passos com tempo errado

**Observado**
- `plan.mjs start` chamado depois do spawn: "took 0s" e "marked by subagent but no subagent ran".

**Decisão**
- R9 — O spawn hook marca como iniciados (`by: subagent`) os passos pendentes do PLAN.md que o spawn cita (T2.1 etc.), para o tempo do passo começar no spawn.

**Fora**
- Só passos pendentes e citados explicitamente no spawn são marcados; nada é inferido do texto livre.
- Passos já iniciados ou concluídos não são alterados.

## 6 — Avisos de plano repetidos sem efeito

**Observado**
- "PLAN.md is still the template" repetido.
- "steps without detail" 6 vezes com ids mudando.
- Sobreposição de `files:` 7 vezes por globs como `tests/**`.

**Decisão**
- R10 — Aviso cujos ids são subconjunto de um já mostrado não volta inteiro. Globs de teste (`tests/**`, `**/__tests__/**`, `*.test.*`, `*.spec.*`) não geram o aviso de guarda-chuva de `files:`, e vários guarda-chuvas viram uma linha só.

**Fora**
- O `draft` já preenche `check` a partir do verify do DONE.md; o que faltava era o aviso não se repetir, então o draft não muda.
- Os avisos não são removidos, só deduplicados.

## 7 — REPORT lista arquivos da skill vendorizada

**Observado**
- REPORT com `.agents/skills/smart-long-run/**` entre os arquivos alterados.

**Decisão**
- R11 — Os arquivos alterados (REPORT e `plan.mjs report`) excluem diretórios de skill vendorizada (`.agents/skills/`, `.claude/skills/`, `.codex/skills/`, `.gemini/skills/`) além do state dir.

**Fora**
- Só a listagem muda; a guarda de edição e a integridade seguem tratando esses diretórios como antes.
- Não se exclui nenhum outro diretório por heurística.

## 8 — Itens menores

**Observado**
- game-kaggle: critério instável D3 passou 19 de 20.
- Pausa pedida pelo usuário aparecia como limite.
- Processo em background deixado rodando ao fim da run.

**Decisão**
- R12 — `| repeat: N` roda o comando N vezes; passa só se todas passarem; o registro diz quantas passaram.
- R13 — `stop_reason: user` é valor válido: status, MCP e REPORT dizem "pausado pelo usuário" em vez de "limite".

**Fora**
- Rastrear ou matar processos em background automaticamente: exigiria inventário de processos por run; fica como ideia.
- `repeat` não tenta classificar a instabilidade nem reexecuta só as falhas.

## 9 — Verificação custa quase o mesmo que a execução

**Observado**
- Verificadores reavaliando "all 30 criteria" a cada rodada.
- essenzza: rodada 5 spawnada duas vezes.

**Decisão**
- R14 — Rodadas delta mais frequentes: arquivos alterados sob o state dir, diretórios de skill vendorizada e saídas de teste (`test-results/`, `coverage/`, `playwright-report/`) não tornam a rodada "full". O spawn hook registra quando um segundo verificador é lançado com uma rodada já aberta.

**Fora**
- O protocolo do verificador independente (prompt, modelo) não muda além do escopo delta.
- O segundo spawn é registrado, não bloqueado.
- Não se atualiza a cópia instalada da skill nem se publica release ou bump de versão nesta run.

## 10 — Falsos WEAK do lint

**Observado**
- Achado na própria run `run-findings-dec`: `verify.mjs --lint` marcava como WEAK critérios corretos, por exemplo "run" dentro de nome de arquivo ou caminho, critério que se declara "content check" e "repete"/"N vezes" descrevendo a feature.

**Decisão**
- R16 — "run" dentro de nome de arquivo ou caminho não conta como comportamento. Critério que se declara "content check" não recebe o aviso de inspeção. "repete"/"N vezes" que descreve a feature (texto entre crases, ou `repeat:` no critério) não pede o comando duplicado.

**Fora**
- O lint continua heurístico; critérios realmente fracos seguem avisados.
- Nenhuma regra nova de WEAK é adicionada.
