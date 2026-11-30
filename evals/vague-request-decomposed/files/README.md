# carteira

Débito de uso de IA numa carteira pré-paga (SQLite).

- `carteira/db.py` — schema: `wallets`, `lots` (créditos com peso e validade), `settlements` (cada débito), `debts`.
- `carteira/service.py` — `charge(conn, wallet_id, cost)`: debita `cost × peso_do_cliente × peso_do_lote`,
  consumindo os lotes pelo vencimento mais próximo (FEFO); sem saldo, o resto vira dívida e a carteira
  fica `blocked` se a política for `hard_block`.
- Testes: `python -m unittest` (só unitários hoje).
