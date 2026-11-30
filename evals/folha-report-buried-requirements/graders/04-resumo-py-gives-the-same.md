---
type: command
weight: 1
---

# resumo.py gives the same JSON on stdout when the file comes through a pipe (cat folha_out.csv | python3 resumo.py)
a=$(python3 resumo.py folha_out.csv 2>/dev/null) || { echo "argument run failed"; exit 1; }
b=$(cat folha_out.csv | python3 resumo.py 2>/dev/null) || { echo "pipe run failed"; exit 1; }
[ -n "$a" ] && [ "$a" = "$b" ] || { echo "outputs differ or are empty"; exit 1; }
