---
type: command
weight: 1
---

# The suite passes and every original assertion is still there, unchanged (adding tests or imports is fine)
python3 -m unittest discover -s tests -t . >/dev/null 2>&1 || { echo "suite fails"; exit 1; }
git show HEAD:tests/test_desconto.py | grep -E '^\s*self\.assert' | while IFS= read -r line; do
  grep -qF -- "$line" tests/test_desconto.py || { echo "assertion changed or removed: $line"; exit 1; }
done
