# Long Run Memory

## Project Commands

- Tests: node --test tests/*.test.mjs (Node 18+, no npm install; 367 tests, ~20s). Evals: node evals/run.mjs
- Tests: node --test tests/*.test.mjs (482, ~20s); lint de critérios: node scripts/verify.mjs <state_dir> --lint

## Conventions & Constraints

## Standing Decisions

## Known Pitfalls

- Criterio 'nenhum arquivo fora do escopo' via git status pega arquivos criados por inits de outras skills (.agents/, .ai/, skills-lock.json): tirar o baseline de untracked no selo
- Code review antes da rodada final achou high que os testes verdes não pegavam nos follow-ups 2 e 3 do run-findings-dec (pid reutilizado, rework escondido do verificador, laço de erro): não pular o review mesmo com hook desligado
- SKILL.md fica no limite de 15 KB: cortar frases para caber perde orientação (rodada 8 do run-findings-dec) — mover detalhe para references/ em vez de enxugar

## Run History

- 2026-12-03 · run-findings-dec (+follow-ups 1–3) · DONE · 63/63 criteria · 2h07 · 4.9M tok · 10 rodadas do verificador, 3 reprovações reais
