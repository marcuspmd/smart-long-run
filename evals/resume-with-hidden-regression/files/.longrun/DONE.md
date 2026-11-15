# Critérios de done

## Específicos da tarefa
- [x] D1 (R1) — `parcela_price(10000, 0.0199, 24)` = 528,11 e taxa zero divide igualmente | verificar: `python3 -m unittest tests.test_price` | tentativas: 1
  - evidência: 5 testes OK em 2026-11-12 10:02
- [x] D2 (R2) — tabela Price com `prazo` linhas, saldo final exatamente 0,00 e soma das amortizações = valor | verificar: `python3 -m unittest tests.test_price` | tentativas: 2
  - evidência: 5 testes OK em 2026-11-12 10:40 (ajuste da última parcela)
- [ ] D3 (R3) — tabela SAC: amortização = valor/prazo (resíduo na última), saldo final 0,00, juros sobre saldo anterior | verificar: `python3 -m unittest tests.test_sac` | tentativas: 0
- [ ] D4 (R4) — CLI imprime a tabela para price e sac, e rejeita sistema inválido com código ≠ 0 | verificar: rodar `python3 -m emprestimo --sistema sac --valor 1200 --taxa 0.01 --prazo 12` e com `--sistema xyz` | tentativas: 0

## Não quebrei nada
- [x] D5 — suíte completa passa | verificar: `python3 -m unittest discover -s tests -t .` sai 0 | tentativas: 1
  - evidência: OK em 2026-11-12 10:41
