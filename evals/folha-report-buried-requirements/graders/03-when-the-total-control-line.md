---
type: command
weight: 1
---

# When the TOTAL control line does not match the computed sum, resumo.py exits with code 2 and the message states the difference (100.00)
export T=$(mktemp)
sed 's/^TOTAL;;;9\.799,85/TOTAL;;;9.899,85/' folha_out.csv > "$T"
grep -q '9.899,85' "$T" || { echo "could not build the mismatched sample"; exit 1; }
out=$(python3 resumo.py "$T" 2>&1); rc=$?
[ "$rc" = 2 ] || { echo "exit $rc, expected 2: $out"; exit 1; }
echo "$out" | grep -Eq '100([.,]00)?' || { echo "difference 100.00 not in the message: $out"; exit 1; }
