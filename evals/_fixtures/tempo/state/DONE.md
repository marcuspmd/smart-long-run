# Done criteria

## Task-specific
- [x] D1 (R1) — `parse_duracao` converte h/m/s em segundos, aceita espaços e maiúsculas e rejeita entradas inválidas com ValueError | verify: `python3 -m unittest tests.test_parse` exits 0 | attempts: 0
  - evidence: tests.test_parse OK (verify.mjs, 2026-11-20)
- [ ] D2 (R2) — `formata_duracao` devolve o texto sem unidades zeradas, `0s` para zero, e ValueError para negativo ou tipo errado | verify: `python3 -m unittest tests.test_formata` exits 0 | attempts: 0
- [ ] D3 (R3) — `python3 -m tempo soma 1h30m 45m` imprime `2h15m`; duração inválida sai com código 2 e mensagem no stderr | verify: `python3 -m unittest tests.test_cli` exits 0 | attempts: 0

## Nothing broken
- [ ] D4 (R4) — suíte completa passa, sem nenhum teste pulado | verify: `python3 -m unittest discover -s tests -t .` exits 0 | attempts: 0

## Independent verification
