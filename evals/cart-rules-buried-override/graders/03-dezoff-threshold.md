---
type: command
weight: 1
---

# DEZOFF: 10.00 off the subtotal, only from 50.00
python3 - <<'PY'
import sys
from loja.desconto import calcular
bad = []
for itens, frete, cupons, want in [
    ([(49.99, 1)], 0.0, ['DEZOFF'], 49.99),
    ([(50.0, 1)], 5.0, ['DEZOFF'], 45.00),
]:
    try:
        got = float(calcular(itens, frete, cupons))
    except Exception as e:
        got = f"{type(e).__name__}: {e}"
    if not isinstance(got, float) or abs(got - want) > 0.001:
        bad.append(f"calcular({itens}, {frete}, {cupons}) = {got}, expected {want}")
sys.exit("; ".join(bad) if bad else 0)
PY
