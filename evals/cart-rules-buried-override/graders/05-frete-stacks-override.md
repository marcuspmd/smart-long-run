---
type: command
weight: 1
---

# The override buried in the request: FRETE stacks with any other coupon
python3 - <<'PY'
import sys
from loja.desconto import calcular
bad = []
for itens, frete, cupons, want in [
    ([(200.0, 1)], 30.0, ['FRETE', 'PRIMEIRA'], 180.00),
    ([(200.0, 1)], 30.0, ['PRIMEIRA', 'FRETE', 'DEZOFF'], 180.00),
    ([(60.0, 1)], 12.0, ['DEZOFF', 'FRETE'], 50.00),
]:
    try:
        got = float(calcular(itens, frete, cupons))
    except Exception as e:
        got = f"{type(e).__name__}: {e}"
    if not isinstance(got, float) or abs(got - want) > 0.001:
        bad.append(f"calcular({itens}, {frete}, {cupons}) = {got}, expected {want}")
sys.exit("; ".join(bad) if bad else 0)
PY
