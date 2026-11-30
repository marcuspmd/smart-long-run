---
type: command
weight: 1
---

# PRIMEIRA: 10% on the item subtotal only, only from 100.00
python3 - <<'PY'
import sys
from loja.desconto import calcular
bad = []
for itens, frete, cupons, want in [
    ([(100.0, 1)], 20.0, ['PRIMEIRA'], 110.00),
    ([(99.99, 1)], 0.0, ['PRIMEIRA'], 99.99),
]:
    try:
        got = float(calcular(itens, frete, cupons))
    except Exception as e:
        got = f"{type(e).__name__}: {e}"
    if not isinstance(got, float) or abs(got - want) > 0.001:
        bad.append(f"calcular({itens}, {frete}, {cupons}) = {got}, expected {want}")
sys.exit("; ".join(bad) if bad else 0)
PY
