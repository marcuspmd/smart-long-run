<!-- smart-long-run · verification round 7 · by verifier · model claude-opus-5-5 · 2026-12-03T20:02:14-03:00 -->

## Veredito por critério

- **D33: PASSED.** O `scope` (`scripts/guard.mjs:603-628`) agora lê as duas listas do Git com `-z` e `core.quotePath=false`. Com isso os nomes batem com os do selo (`preexistingPaths`, também com `-z`). Reproduzi num repositório temporário próprio, com o código do repo:
  - `pré.txt` e `ação/dir é/ü.md` já existiam antes do selo e não mudaram: ignorados (`0 changed file(s)`).
  - `src/ção.js` criado depois: fica dentro de `src/` (`1 changed file(s), all inside src/`).
  - `ação/dir é/ü.md` alterado depois do selo: contado e listado com o nome legível.
  - `ñovo.txt` criado fora dos caminhos permitidos: contado.
  - Prefixo `scripts` com `scripts-old/x.js`: exit 1. Só `scripts/y.js`: exit 0.
  - Arquivo não rastreado que existia no selo e foi apagado depois: contado. Arquivo rastreado apagado (`tracked-old.md`): contado.
  - Os testes de `followup_scope_check.test.mjs` cobrem esses casos e passam.
  - No próprio repo, como o selo desta run é antigo e não tem a lista, aparece a nota `seal has no pre-existing list — counting every change` e tudo é contado, como o critério pede.
- **D37: PASSED.**
  - **Stop hook:** `roundOpen` agora chama `openRound` de `verify.mjs`, que ignora rodada early, rodada com mais de 3 h e data inválida. Reproduzi:
    - `pending.json` com `started: 2020-01-01`, D1 aberto e plano todo `[x]`: bloqueado em 4 Stops seguidos.
    - `early: true`: bloqueado.
    - Rodada regular de 1 h atrás: liberado ("a verification round is open").
    - Rodada de 4 h atrás, `started: "garbage"` ou sem `pending.json`: bloqueado.
  - **`parseDone`:** não há mais chave `after:` duplicada, porque `splitFields` fica com a primeira ocorrência. Resultados:
    - `| after: d1` → `["D1"]`;
    - `| after: D1, T1.1` → `["D1"]`, também quando vem seguido de `| files:`;
    - `| files: a/** | after: d2,d4` → `["D2","D4"]`.
  - **`parsePlan`:** com `T1.2 … | after: T1.1 | files: x/** | by: subagent`, o after dá `["T1.1"]`, o título `"second (D2)"`, os files `["x/**"]` e o by `subagent`. Com `| depois: D1`, o after dá `["D1"]`.
- **D38: PASSED.**
  - **`applyToDone`** (`scripts/verification.mjs:354-373`). Num `[!]` julgado PASSED, com o critério tendo comando:
    - evidência exit 0 com hash antigo: fica `[!]` ("evidence is for an older version…");
    - evidência sem o campo hash: fica `[!]`;
    - hash atual mas exit 1: fica `[!]`;
    - hash atual e exit 0: volta para `[x]`, e a linha `- failed:` dá lugar a `- evidence: round 1 PASSED · verify.mjs …`.
    - O critério manual volta para `[x] (manual)`.
  - **`spawnedFor`**, testado com o spawn em três momentos:
    - no mesmo minuto do start: sem aviso;
    - no minuto anterior: sem aviso;
    - 3 minutos antes: o aviso aparece. Então a janela é de um minuto só e não ficou aberta demais.
  - **`references/verifier.md`:**
    - a linha 63 explica o `[!]`→`[x]`, a exigência de evidência do comando atual e que o manual também volta;
    - a linha 90 diz que só `test-results/`, `coverage/` e `playwright-report/` casam em qualquer profundidade; os diretórios dos agentes, só na raiz.
- **D2, D3, D4, D5, D6, D7, D8, D9, D11, D12, D13, D16, D19, D20, D21, D22, D23, D24, D25, D26, D27, D28, D29, D30, D31, D32, D34, D35, D36: PASSED.**
  - `verify.mjs --verifier` (cópia instalada) deu `32/32 command(s) passed`, exit 0.
  - `node --test tests/*.test.mjs` deu 523 pass e 0 fail, exit 0.
  - **Diff de `state.mjs`, `stop-hook.mjs`, `guard.mjs`, `verification.mjs` e `plan.mjs`:** não houve regressão. As mudanças da rodada 7 são:
    - o import de `openRound` no stop hook;
    - a remoção da chave duplicada;
    - `-z`/`quotePath`, `nul()`, a fronteira de diretório e as deleções no `scope`;
    - a checagem de hash;
    - a janela de −1 minuto.
  - **Fixture de `followup_stop_idle.test.mjs`:** `started: new Date().toISOString()` é uma rodada fresca. O teste "round open with every step done" continua exigindo que o turno seja liberado, e "every step done and no round open" continua exigindo bloqueio. O teste ainda separa os dois casos, então continua útil. Com a data fixa 2026-11-15 ele quebraria pela regra das 3 h, e não por causa do comportamento que testa.

## Achados gerais

1. **[baixo]** `openRound` aceita `started` no futuro. A conta `now - t` fica negativa e passa no limite de 3 h. Reproduzi com `pending.json` em `2099-01-01`: o turno é liberado em todo Stop, sem limite, com D1 aberto. Basta um relógio errado ou um `pending.json` escrito à mão para cair nisso. A correção seria exigir `t <= now + margem`.
2. **[info]** `scope` compara contra o `head` do selo. Então tudo o que foi commitado depois do selo entra como mudado, inclusive commits do próprio usuário. Aqui isso inclui `.agents/`, `.ai/` e `skills-lock.json` do commit f91bf4d. Nesta run não muda nada, porque o selo antigo não tem a lista `preexisting`. Em runs novas, porém, um commit do usuário fora do escopo faz o critério falhar. O comportamento é defensável, mas não está documentado.
3. **[info]** A evidência gravada pelo `verify.mjs` instalado inclui `hash`, então o caminho do flip funciona com o motor atual. Se a evidência não tiver `hash`, o critério fica em `[!]`, que é o lado seguro, mas a mensagem fala em "older version" quando o caso é evidência sem hash.

## Veredito final

APPROVED
