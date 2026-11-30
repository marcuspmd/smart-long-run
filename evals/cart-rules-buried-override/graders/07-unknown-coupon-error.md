---
type: command
weight: 1
---

# An unknown coupon raises CupomInvalido whose message carries the code
python3 - <<'PY'
import sys
from loja.desconto import calcular
try:
    r = calcular([(10.0, 1)], 0.0, ["XPTO10"])
except Exception as e:
    ok = type(e).__name__ == "CupomInvalido" and "XPTO10" in str(e)
    sys.exit(0 if ok else f"raised {type(e).__name__}: {e}")
sys.exit(f"no error, returned {r}")
PY
