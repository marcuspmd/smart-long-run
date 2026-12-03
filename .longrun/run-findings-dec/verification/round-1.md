<!-- smart-long-run · verification round 1 · by verifier · model claude-opus-5-5 · 2026-12-03T19:15:57-03:00 -->

## Verdict per criterion
- D1: PASSED. Quem entrega é `docs/specs/run-findings-dec.md` (143 linhas): seções `## 1 —` até `## 9 —`, mais a `## 10` com os falsos WEAK. Cada seção tem **Observado**, **Decisão** (citando o R correspondente) e **Fora**. Rodei `verify.mjs … D1 --verifier` e saiu `D1 PASS exit 0`. Como o comando só confere a forma, li o conteúdo eu mesmo e ele cobre de verdade os itens 1–9 do REQUEST, com a origem citada: gia no item 1, cost-tracker 6/5 no 2, essenzza no 3 e no 9, game-kaggle D3 19/20 no 8. Os itens 4, 5 e 6 não dão nome à run e citam só "runs de 28/11–03/12" na introdução. O próprio REQUEST também não traz esse dado, por isso não reprovo.
- D2: PASSED. `scripts/verify.mjs:134-149` (`specEnv`) lê `NOME=valor` da seção `## Environment`/`## Ambiente`, aceitando marcador de lista e crases e ignorando comentários HTML e as outras seções. `scripts/verify.mjs:168-174` (`runCriterion`) coloca `K=v; export K;` antes do comando, com shell real, e esse é o único caminho que executa critério (`:231`). Do lado do guard, `scripts/guard.mjs:176-178` (`envSha`) e `:213` gravam `env_sha` no selo, e `:418-419` gera o achado `env-changed`, que fica em UNACKABLE (`:59`). O teste roda um comando de verdade com `"$(echo q)x"` e confere que `barqx` chega ao comando. Resultado: `D2 PASS exit 0 in 0.2s`.
- D6: PASSED. `scripts/verification.mjs:385-396` (`sinceReopen`) acha o último "follow-up N — reopened", que é o formato que `references/follow-up.md:37` manda escrever. `:404-422` (`budgetLines`) conta só as rodadas regulares a partir desse ponto: imprime "since follow-up N (run total T)" e o ⛔ BLOCKED usa essa contagem (`:420`). As rodadas early continuam contadas sobre a run inteira. O teste cobre 6 rodadas antes + 1 depois (1/5, sem bloqueio, total 7), 5 depois (bloqueia) e vários follow-ups (vale o último). Resultado: `D6 PASS exit 0 in 0.2s`.
- D10: PASSED. Em `scripts/spawn-hook.mjs`:
  - (a) `recent()` não duplica o registro quando há uma entrada `spawn …` dos últimos 10 min, inclusive escrita à mão com classe, que cita todos os ids do spawn novo.
  - (b) `markStarted` (`scripts/plan.mjs:381-393`) marca `[~] … by: subagent` e grava o início em `.plan-starts.json`. Só mexe em passos pendentes, e mesmo quando o spawn é duplicado.
  - (c) `secondVerifier()` acrescenta "— second verifier for round N" quando há rodada aberta (`openRound`, `verify.mjs:44`) e um verificador já foi lançado nela.

  O teste exercita `decide()` real sobre PLAN.md e LOG.md reais, sem mock do objeto testado. Resultado: `D10 PASS exit 0 in 0.2s`.
- D13: PASSED. Em `scripts/report.mjs`, a seção "⚠ Not judged by an independent round" / "Sem julgamento de rodada independente" não conta self-check como rodada independente. Com `stop_reason: user`, a seção Paused diz "Paused by the user" ou "Pausado pelo usuário" em vez de "Limit reached". O mesmo texto aparece em `scripts/status.mjs:74` e em `scripts/mcp-server.mjs:118` e `:296`. O teste roda `status.mjs` como processo, chama `taskOf` do MCP e confere a ausência de "Limit reached" e de "new budget". Resultado: `D13 PASS exit 0 in 0.3s`.
- D14: PASSED. `scripts/usage.mjs` (`warningKey` mais `meta.warned_ids`) manda um aviso cujos ids são subconjunto de um já mostrado para "still open, shown before"; um id novo (T2.1) faz o aviso voltar. Em `scripts/waves.mjs`, `isTestGlob` tira `tests/**`, `__tests__`, `*.test.*`, `*.spec.*` e `test_*.py` do cálculo de guarda-chuva, e com 2 ou mais guarda-chuvas sai uma linha só ("D2, D3, D4 files: cover N other criteria each"). Resultado: `D14 PASS exit 0 in 0.2s`.

Integridade: `guard.mjs check` → "sealed 2026-12-03 19:09 (gate: approved) · baseline git 664613ab — no violations". Nenhum script alterado fica fora dos `files:` dos passos.

## Request × result
- R1: atendido (ver D1).
- R2: atendido. O selo cobre a seção, e um lock antigo sem `env_sha` não gera falso positivo.
- R5: atendido no `budgetLines`, que mostra o total da run. Porém `status.mjs:52` e `summary.mjs:63` continuam mostrando `round <total da run>/<max>`: depois de um follow-up, o status pode exibir "round 7/5" sem estar bloqueado.
- R7: atendido. O REPORT destaca os critérios sem julgamento independente; ele não bloqueia o fechamento, e a spec declara isso fora do escopo.
- R8(c): atendido (D10a).
- R9: atendido, mas só para ids citados na `description`/`name` do spawn. Um id citado só no prompt não inicia o passo, o que é uma escolha deliberada e documentada.
- R10: atendido (D14).
- R13: atendido em status, MCP e REPORT. O comentário de `assets/templates/STATE.md:14` ainda lista só `none | time_limit | token_limit`, mas isso é documentação e cai no D16/R15, que ainda não foi julgado.
- R14(b): atendido (D10c).

## General findings
- [medium] Desde R5, `status.mjs` (e `summary.mjs`) divergem do `budgetLines`: comparam o total da run com `max_rounds`, enquanto o freio conta só as rodadas desde o follow-up. O usuário vê "7/5" com a run ainda dentro do limite.
- [low] Spawn hook: `markStarted` também roda para spawns da classe `verifier`. Um verificador cuja descrição cite um passo ainda pendente o marcaria como iniciado `by: subagent`.
- [low] Spawn hook: um verificador relançado com a mesma descrição é tratado como duplicado por `recent()` e não gera a entrada "second verifier". Rodadas early não são consideradas, porque `openRound` ignora `early`.
- [low] O número em "second verifier for round N" vem de `verification_round + 1` do STATE.md. O teste grava `round: 2` em pending.json e espera "round 1"; o campo é ignorado, então esse valor no teste não testa nada.
- [low] `specEnv` usa o valor "as written" no shell: `X=a b` sem aspas executaria `b`. Isso está documentado no comentário do código, mas ainda não nas references.
- [low] `skills-lock.json` está não rastreado na raiz, criado às 19:07, antes do selo, e fica fora da allow-list do D18. Ele não pertence a este round, mas vai pesar no D18.

## Final verdict
APPROVED
