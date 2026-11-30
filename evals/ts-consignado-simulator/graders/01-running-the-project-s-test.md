---
type: command
weight: 1
timeout: 300
---

# Running the project's test command (npm test) exits 0, with test files that cover the installment, the amortization table and the margin check
[ -d node_modules ] || npm install --silent >/dev/null 2>&1 || { echo "npm install failed"; exit 1; }
npm test --silent >/dev/null 2>&1 || { echo "npm test fails"; exit 1; }
t=$(find . -path ./node_modules -prune -o \( -name '*.test.*' -o -name '*.spec.*' \) -type f -print | xargs cat 2>/dev/null)
for k in 'parcela|installment|price|pmt' 'amortiza|schedule|tabela' 'margem|margin|35'; do
  echo "$t" | grep -qiE "$k" || { echo "no test about: $k"; exit 1; }
done
