# Long Run Memory

## Project Commands

- Tests: node --test tests/*.test.mjs (Node 18+, no npm install; 367 tests, ~20s). Evals: node evals/run.mjs
- Tests: node --test tests/*.test.mjs (482, ~20s); lint de critérios: node scripts/verify.mjs <state_dir> --lint

## Conventions & Constraints

## Standing Decisions

## Known Pitfalls

- Criterio 'nenhum arquivo fora do escopo' via git status pega arquivos criados por inits de outras skills (.agents/, .ai/, skills-lock.json): tirar o baseline de untracked no selo
- SKILL.md fica no limite de 15 KB: cortar frases para caber perde orientação (rodada 8 do run-findings-dec) — mover detalhe para references/ em vez de enxugar

## Run History

- 2026-12-03 · run-findings-dec (+follow-up 1) · DONE · 38/38 criteria · 55m · 3M tok · 7 rodadas do verificador, 3 reprovações reais
