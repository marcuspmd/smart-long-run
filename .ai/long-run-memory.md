# Long Run Memory

## Project Commands

- Tests: node --test tests/*.test.mjs (Node 18+, no npm install; 367 tests, ~20s). Evals: node evals/run.mjs
- Tests: node --test tests/*.test.mjs (482, ~20s); lint de critérios: node scripts/verify.mjs <state_dir> --lint

## Conventions & Constraints

## Standing Decisions

## Known Pitfalls

- Criterio 'nenhum arquivo fora do escopo' via git status pega arquivos criados por inits de outras skills (.agents/, .ai/, skills-lock.json): tirar o baseline de untracked no selo

## Run History

- 2026-12-03 · run-findings-dec · WAITING_USER (D18 decisão) · 27/28 criteria · 37m · 2.2M tok
