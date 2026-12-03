<!-- smart-long-run · verification round 6 · by verifier · model claude-opus-5-5 · 2026-12-03T19:57:43-03:00 -->

## Veredito por critério

Rodei `node …/verify.mjs .longrun/run-findings-dec D29 … D28 --verifier` e o resultado foi **30/30 PASS**. A suíte `node --test tests/*.test.mjs` deu **513 pass, 0 fail**.

- **D29: PASSED.** O código está em `scripts/stop-hook.mjs:181-199` (`roundOpen`, `idleWaiting`) e é chamado em `:260-264`, antes do contador. Por isso um turno ocioso não conta como continuação forçada: não mexe em `data.count`/`total` nem em `sig`. Testei e os casos batem com o pedido:
  - só subagentes em andamento e nada pronto: o turno é liberado;
  - um passo pronto: bloqueia;
  - um passo `by: main` em andamento: bloqueia;
  - tudo feito e nenhuma rodada aberta: bloqueia.

  Há uma falha que o critério não nomeia (ver achados gerais): um `pending.json` antigo ou de rodada early deixa a run terminar com critérios abertos e nada em andamento.
- **D30: PASSED.** `stepAfter` em `scripts/plan.mjs:60-63` é usado em `:97`; `parsePlan` está em `scripts/state.mjs:150,194,202`. Montei uma run temporária com `T1.2 | after: T1.1` e `T1.3 | depois: D1`:
  - com T1.1 pendente, o ready dá `[T1.1, T1.4]`;
  - depois de marcar T1.1 `[x]`, dá `[T1.2, T1.3, T1.4]`.
  - O título fica `"second (D2)"`, os criteria `["D2"]` e o after `["T1.1"]`; o `after:` não vaza para o título.
- **D31: PASSED.** O código é `applyToDone` em `scripts/verification.mjs:343-368`. Ele só faz a troca `[!]`→`[x]` quando o critério com comando tem `latestEvidence` com exit 0. Um critério manual também volta, com `(manual)`. Evidência falhando ou ausente fica em `[!]`, e a saída diz o motivo (`:752-753`). O teste `followup_record_flip` cobre os quatro casos.
- **D32: PASSED.** `spawnedFor` em `scripts/plan.mjs:351-364` exige `by: subagent` e uma entrada `## … — spawn (` com o id do passo a partir do minuto do start. O regex não confunde T1.1 com T1.10. É usado em `:1197`. Os testes mostram que main e subagent sem spawn ainda avisam, e subagent com spawn não avisa.
- **D33: FAILED.** `guard.mjs scope` erra com nomes de arquivo acentuados. A causa está em `scripts/guard.mjs:613-614`: `git diff --name-only` e `ls-files -o` rodam sem `-z` e sem `core.quotePath=false`. O Git devolve esses nomes entre aspas e com escapes octais (`"pr\303\251.txt"`). Já a lista do selo (`preexistingPaths`, `:138`, com `-z`) guarda `pré.txt`, então as chaves nunca casam. Reproduzi num repositório temporário, com o código do repo:
  - um arquivo não rastreado `pré.txt` que já existia no selo e não mudou é contado: `scope: 1 changed file(s) outside src/: "pr\303\251.txt"`;
  - `src/ção.js`, criado dentro do caminho permitido, sai como fora: `"src/\303\247\303\243o.js"`.

  Isso traz de volta exatamente o falso positivo do D18 que o R21 queria eliminar. O resto funciona:
  - arquivo existente antes do selo e não mudado: ignorado;
  - arquivo criado depois, fora dos caminhos: contado;
  - arquivo existente antes do selo e modificado: contado;
  - state dir: ignorado;
  - selo antigo: mostra a nota;
  - arquivo rastreado apagado: contado;
  - caminho com espaço (`docs/old file.md`, `src/new file.js`): correto;
  - `--all-protected`: um só `check` (`stats.checks`).
- **D34: PASSED.** `roundsSinceReopen` em `scripts/verification.mjs:445-455` decide pela ordem das entradas no LOG, não pela hora com precisão de minuto. `budgetLines` (`:467`) e `summary.mjs:55` usam essa função. O `TOOLING` em `:182` passou a pegar `(^|\/)(test-results|coverage|playwright-report)\/`. Os testes cobrem rodada no mesmo minuto antes e depois do reopen, `packages/a/coverage/x`, e confirmam que `src/coverage.js` ainda conta.
- **D35: PASSED.** Em `scripts/verify.mjs:296-326`:
  - `left` é um orçamento total para as N execuções, e o corte vira `exit 124`;
  - o registro ganha `duration_each_s`;
  - `shellPitfalls` (`:120`) passou para `[#0-9@*-]`, sem `$?`, `$$` ou `$!`;
  - `emptyRun` (`:257,267-270`) aceita `ℹ tests 0` e `ℹ pass 0`/`ℹ skipped N`, ancorado no início da linha.

  O teste `review_spec_env` agora se chama "an unbalanced $( line is skipped…" e testa exatamente isso. A asserção alterada em `tests/verify_lint_shell.test.mjs:22-24` trocou `"code=$?;"` por `"n=$#;"`. Isso atende o R22: `$?` deixou de ser marcado e virou caso negativo em `followup_verify_lows:29-30`. Nenhuma cobertura foi perdida.
- **D36: PASSED.** O comando passou. Conferi o conteúdo:
  - `SKILL.md:81`: o "Nothing broken" cita `guard.mjs scope <state_dir> <paths…>`;
  - `references/state-files.md:164`: scope e `preexisting`; `:79`: o `after:` de passo; `:106`: repeat com orçamento total e `duration_each_s`;
  - `references/environments.md:58`: o stop hook libera o turno sem contar continuação;
  - `references/verifier.md:63`: a troca `[!]`→`[x]`;
  - `references/parallel.md:35`: o `after:` de passo e o aviso de passo rápido;
  - `docs/commands.md:62`.

  `SKILL.md` tem 14995 bytes e `skill_size` passa. Há duas imprecisões leves (ver achados gerais).
- **D2, D3, D4, D5, D6, D7, D8, D9, D11, D12, D13, D16, D19, D20, D21, D22, D23, D24, D25, D26, D27, D28: PASSED.** Todos deram PASS no `verify.mjs --verifier`. Passei pelo diff das mudanças do follow-up em `summary.mjs`, `verify.mjs`, `guard.mjs` (`ack`/`ackMany` com `violations` opcional) e `state.mjs`: não vi regressão que esses critérios nomeiem. A exceção é o `after:` do `parseDone`, um ponto que nenhum critério nomeia (ver achados gerais).

## Pedido × resultado

Releitura do adendo "follow-up 1":

| Atrito listado | Requisito | Estado |
|---|---|---|
| stop hook forçando continuação só com subagentes rodando | R17 / D29 | corrigido; falha com `pending.json` antigo |
| "ready now" ignorando `after:` de passo | R18 / D30 | corrigido |
| `record` não voltando `[!]`→`[x]` | R19 / D31 | corrigido |
| aviso de passo rápido com subagente confirmado | R20 / D32 | corrigido |
| escopo pegando arquivos de antes do selo (D18) | R21 / D33 | corrigido para nomes ASCII; falha com nomes acentuados |
| cópia instalada antiga | — | declarada fora de escopo no SPEC, de forma explícita e razoável |
| lows de "Out-of-scope ideas" | R22 / D34, D35 | todos tratados |

Os lows de "Out-of-scope ideas" que o R22 cobre são: minuto do `sinceReopen`, timeout do repeat, `$?`/`$$`/`$!`, `TOOLING` em qualquer profundidade, `check` duplo no `--all-protected` e `ℹ tests 0`.

Dois pontos do texto original não foram tratados, mas o R22 não os pede:
- `sinceReopen` ainda depende do título exato "follow-up N — reopened".
- `heavy()` (`verify.mjs:55-57`) continua usando `duration_s`, que é o total das N execuções. Um critério com `repeat: 3` de 25 s é tratado como pesado. Dá para defender, porque é o custo real de rodar de novo, mas o "infla `heavy()`" original continua.

## Achados gerais

1. **[alto] O stop hook libera o turno com uma rodada antiga ou early "aberta".**
   - `roundOpen` (`stop-hook.mjs:182`) só verifica se `pending.json` existe.
   - Reproduzi assim: plano todo `[x]`, D1 `[ ]` em aberto e `pending.json` com `started: 2020-01-01`. Três Stops seguidos imprimiram "a verification round is open — the turn may end" e nenhum bloqueou, sem limite de vezes.
   - Basta um `scope` sem `record` (verificador que caiu ou foi esquecido) para a run parar com critérios abertos.
   - O repo já tem `openRound()` em `verify.mjs:44-51`, que ignora rodada early e rodada com mais de 3 h. O hook deveria usar essa função.
2. **[médio] Regressão em `parseDone`.** O follow-up colou uma segunda chave `after:` no objeto (`scripts/state.mjs:131`, na linha do `files:`), e ela sobrescreve a primeira (`:130`). Comparando com a cópia instalada:
   - `| after: d1` em minúsculas: o repo dá `[]`, a instalada dá `["D1"]`. A dependência se perde e `waves.mjs` mostra D2 como pronto.
   - `| after: D1, T1.1`: os ids de passo vazam para o `after` do critério, e `waves.mjs` imprime "⚠ D3 after T1.1: no such criterion".

   Parece uma edição feita por engano. A correção é remover a duplicata.
3. **[baixo] Outros limites do `guard.mjs scope`.**
   - Um arquivo não rastreado que existia no selo e foi apagado depois não aparece em lugar nenhum.
   - O prefixo sem barra casa demais: `scripts` também aceita `scripts-old/`.
   - `lines()` faz trim, o que estraga nomes com espaço no fim.
4. **[baixo] D31 não confere o hash.** `latestEvidence` não verifica se a evidência é da versão atual do comando, então uma evidência de exit 0 de um `verify` antigo serve para voltar o critério a `[x]`.
5. **[baixo] Imprecisões nas docs.**
   - `references/verifier.md:90` diz "the tooling dirs match at any depth", mas só `test-results`/`coverage`/`playwright-report` casam em qualquer profundidade; `.agents/` e os outros só na raiz.
   - `verifier.md:63` não menciona que um critério manual também volta para `[x]`.
6. **[baixo] Atraso de minuto no D32.** `spawnedFor` corta pelo minuto do start. Um spawn registrado no minuto anterior ao `plan.mjs start` não conta, e o aviso continua aparecendo.

## Veredito final

REJECTED (D33)
