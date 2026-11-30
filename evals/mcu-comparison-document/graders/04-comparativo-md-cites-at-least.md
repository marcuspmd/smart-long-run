---
type: command
weight: 1
---

# comparativo.md cites at least 5 distinct source URLs supporting its technical claims
[ -f comparativo.md ] || { echo "comparativo.md missing"; exit 1; }
n=$(grep -oE 'https?://[^ )>"`]+' comparativo.md | sed 's/[.,;]*$//' | sort -u | wc -l | tr -d ' ')
[ "$n" -ge 5 ] || { echo "$n distinct URLs"; exit 1; }
