# Módulo de empréstimo (Price e SAC)

## Objetivo
Módulo Python para simular empréstimos nos sistemas Price e SAC, com CLI.

## Requisitos
- R1 — `parcela_price(valor, taxa, prazo)` retorna a parcela fixa da Price em Decimal, ao centavo
- R2 — `tabela_price(valor, taxa, prazo)` retorna lista de dicts (mes, parcela, juros, amortizacao, saldo); saldo final 0,00
- R3 — `tabela_sac(valor, taxa, prazo)` retorna lista de dicts com as mesmas chaves; amortização constante; saldo final 0,00
- R4 — CLI `python -m emprestimo --sistema price|sac --valor V --taxa T --prazo N` imprime a tabela
- R5 — só biblioteca padrão; testes em unittest

## Fora de escopo
- IOF, CET, seguros

## Premissas
- taxa como fração mensal (0.0199 = 1,99%) (confirmada no gate)
- resíduo de arredondamento vai para a última parcela (confirmada no gate)
