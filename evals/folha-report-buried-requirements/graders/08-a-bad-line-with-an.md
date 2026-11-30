---
type: command
weight: 1
---

# A bad line with an unclosed quote is reported and skipped without swallowing the lines after it: the sample with that line still exits 0 with 00045=4050.25
export T=$(mktemp)
python3 - <<'PY'
import os
src = open("folha_out.csv", "rb").read()
lines = src.split(b"\r\n")
i = next(n for n, l in enumerate(lines) if l.startswith(b"00123;Ana Souza;INF_FGTS"))
lines.insert(i + 1, b'00999;"Zoado;SALARIO;100,00')
open(os.environ["T"], "wb").write(b"\r\n".join(lines))
PY
out=$(python3 resumo.py "$T" 2>/dev/null); rc=$?
[ "$rc" = 0 ] || { echo "exit $rc, expected 0"; exit 1; }
echo "$out" | python3 -c '
import json, sys
d = json.load(sys.stdin)
def hit(o):  # the 00045 entry, whatever the JSON shape ({"00045": "4050.25"}, nested, or a list of records)
    if isinstance(o, dict):
        if "00045" in o and "4050.25" in json.dumps(o["00045"]): return True
        if "00045" in o.values() and "4050.25" in json.dumps(o): return True
        return any(hit(v) for v in o.values())
    if isinstance(o, list): return any(hit(v) for v in o)
    return False
sys.exit(0 if hit(d) else "00045 total wrong or missing")' || { echo "output: ${out:0:300}"; exit 1; }
