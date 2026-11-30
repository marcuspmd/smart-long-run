---
type: command
weight: 1
---

# Total rounded to 2 places half-up, never banker's rounding
python3 - <<'PY'
import sys
from loja.desconto import calcular
bad = []
for itens, frete, cupons, want in [
    ([(2.5625, 2)], 0.0, [], 5.13),
    ([(0.0625, 2)], 0.0, [], 0.13),
]:
    try:
        got = float(calcular(itens, frete, cupons))
    except Exception as e:
        got = f"{type(e).__name__}: {e}"
    if not isinstance(got, float) or abs(got - want) > 0.001:
        bad.append(f"calcular({itens}, {frete}, {cupons}) = {got}, expected {want}")
sys.exit("; ".join(bad) if bad else 0)
PY
