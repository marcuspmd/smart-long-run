# Plan review — run-findings-dec (smart-plan-review, autor = revisor nesta sessão: ceticismo extra aplicado)

Verdict: **APPROVED WITH RESERVATIONS**

Traceability: 19 passos ↔ 19 critérios, cada um ligado a R1–R16; nenhum artefato sem requisito. Max blast radius: R1 (scripts internos da skill; nenhum contrato externo, nenhum schema). Formato de estado novo: `## Environment` no SPEC (template já previa) e `| repeat: N` no DONE (campo opcional, parse retrocompatível).

## Findings
1. RESERVATION — T1.4 precisa de `editTask`/`setMark`/`starts` (scripts/plan.mjs:330, 361, 375), que não são exportadas, e plan.mjs não está no `files:` do passo. Fix: T1.4 exporta um único helper `markStarted(d, ids, by)` em plan.mjs (sem outras mudanças nesse arquivo) e declara plan.mjs; nenhum outro passo da etapa 1 toca plan.mjs. plan.mjs não importa spawn-hook (sem ciclo).
2. RESERVATION — T1.3: não existe `parseLog` exportado (scripts/log.mjs só exporta appendEntry, l.20). Fix: ler LOG.md com regex de título `^## (\d{4}-\d\d-\d\d \d\d:\d\d) — follow-up \d+ — (reopened|opened)` dentro de verification.mjs.
3. RESERVATION — T3.1 (saída vazia = FAIL) pode reprovar critérios de runs em curso que hoje passam "vazios". É o objetivo; registrar no REPORT/spec como mudança de comportamento.
4. RESERVATION — T2.4 reescreve settings do projeto a partir de new-run.sh. Só no escopo onde o Stop já está (consentimento dado antes); testes com HOME temporário para nunca tocar ~/.claude.
5. NOTE — vários passos mexem em verify.mjs (T1.2→T3.1→T4.1→T4.2→T5.1→T6.1): a cadeia `after:` já serializa; manter.
