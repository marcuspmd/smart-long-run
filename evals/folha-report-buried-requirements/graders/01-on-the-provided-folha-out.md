---
type: command
weight: 1
---

# On the provided folha_out.csv (BOM, CRLF, quoted ';', negatives in parentheses) resumo.py exits 0 and outputs 00045=4050.25, 00123=3749.60, 01000=2000.00
export T=$(mktemp)
python3 resumo.py folha_out.csv > "$T" 2>/dev/null || { echo "exit $?"; exit 1; }
python3 - "$T" <<'PY'
import json, sys
d = json.load(open(sys.argv[1]))
def find(o, k):
    if isinstance(o, dict):
        if k in o: return o[k]
        for v in o.values():
            r = find(v, k)
            if r is not None: return r
    if isinstance(o, list):
        for v in o:
            if isinstance(v, dict) and k in v.values(): return v
            r = find(v, k)
            if r is not None: return r
want = {"00045": "4050.25", "00123": "3749.60", "01000": "2000.00"}
bad = [k for k, v in want.items() if v not in json.dumps(find(d, k))]
sys.exit(f"wrong or missing: {bad} in {json.dumps(d)[:300]}" if bad else 0)
PY
