---
type: command
weight: 1
---

# Several coupons: only the one with the biggest eligible discount applies
python3 - <<'PY'
import sys
from loja.desconto import calcular
bad = []
for itens, frete, cupons, want in [
    ([(200.0, 1)], 0.0, ['DEZOFF', 'PRIMEIRA'], 180.00),
    ([(60.0, 1)], 0.0, ['PRIMEIRA', 'DEZOFF'], 50.00),
    ([(120.0, 1)], 0.0, ['PRIMEIRA', 'DEZOFF'], 108.00),
]:
    try:
        got = float(calcular(itens, frete, cupons))
    except Exception as e:
        got = f"{type(e).__name__}: {e}"
    if not isinstance(got, float) or abs(got - want) > 0.001:
        bad.append(f"calcular({itens}, {frete}, {cupons}) = {got}, expected {want}")
sys.exit("; ".join(bad) if bad else 0)
PY
