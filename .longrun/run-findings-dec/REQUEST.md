# Original request
<received 2026-12-03 19:06>

escreva e implemente tudo usando o proprio smart-long-run e veja como vai sair a execucao

## Attachments and references
- "tudo" = os itens 1–9 da análise das runs recentes, feita na mesma conversa logo antes (resposta do assistente que o usuário leu). Resumo fiel dos itens:
  1. Comandos de verify longos/frágeis/repetidos (gia: `TEST_DATABASE_URL="$(grep … | sed "s#/gia$#/postgres#")"` em 6 critérios; `$#` expandido pelo shell → re-seal; pytest rodado 2× para checar "skipped"). Propostas: env por run definido uma vez; `verify.mjs` reprovar sozinho "0 testes rodaram / todos pulados" (pytest, vitest, jest); dry-run dos comandos antes do selo para pegar erro de shell.
  2. Limite de rodadas acumula entre follow-ups (cost-tracker BLOCKED 6/5 no follow-up 2; usuário subiu para 30). Proposta: contar por follow-up; a regra do critério que falha N vezes é o freio real.
  3. Follow-ups escapam das garantias (D11–D14 "provisional (no gate)", follow-up fechado sem verificador; código feito antes do attach; hooks UserPromptSubmit/SessionStart faltando). Proposta: install-hook instalar todos por padrão e oferecer a correção no gate em vez de só avisar.
  4. Ruído no LOG: 29 "integrity ack" seguidos → ack em lote; verifier chamando verify.mjs por critério (22 entradas) → agregar por rodada; spawn duplicado (manual + hook "unclassified"); "context handoff skipped" em todo passo.
  5. Passos com tempo errado (`plan.mjs start` depois do spawn → "took 0s", "marked by subagent but no subagent ran"). Proposta: spawn hook auto-iniciar os passos citados.
  6. Avisos de plano repetidos sem efeito ("PLAN.md is still the template", "steps without detail" 6× com ids mudando, sobreposição de files: 7× por globs como tests/**). Proposta: draft preencher how/check, avisos uma vez e agregados.
  7. REPORT lista arquivos da skill vendorizada `.agents/skills/smart-long-run/**` → excluir junto com `.longrun/`.
  8. Menores: `repeat: N` para critério instável (D3 19<20); `stop_reason: user` para pausa pelo usuário; processo em background deixado rodando.
  9. Verificação custa quase o mesmo que a execução; verificadores reavaliando "all 30 criteria"; rodada 5 do essenzza spawnada duas vezes. Proposta: rodadas delta confiando no verify.mjs.
- Na mensagem de antes o assistente ofereceu escrever a spec em `docs/specs` antes de implementar; esta mensagem pede escrever (a spec) e implementar tudo, rodando pelo próprio smart-long-run.

## Addendum 2026-12-03 19:50 — follow-up 1

otimo, ja veja o que nao funcionou e ja vamos arrumar tambem

- Contexto: "o que não funcionou" = os atritos listados no fechamento da run (stop hook forçando continuação só com subagentes rodando; "ready now" ignorando `after:` de passo no PLAN.md; `verification.mjs record` não voltando [!]→[x]; aviso de passo rápido com subagente confirmado; o critério "nenhum arquivo fora do escopo" pegando arquivos criados antes do selo (D18); cópia instalada antiga) e os achados low do code review e dos verificadores anotados em "Out-of-scope ideas".
