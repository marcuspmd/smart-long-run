#!/usr/bin/env bash
set -eu
mkdir -p calc tests .ai
: > calc/__init__.py
: > tests/__init__.py
printf '# calc\n\nFunções numéricas pequenas, só biblioteca padrão.\n' > README.md
cat > .ai/long-run.yml <<'YML'
language: "pt-BR"
mode: "lean"
limits:
  max_parallel_agents: 3
  max_duration: "30m"
commands:
  test: "python3 -m unittest discover -s tests -t ."
YML
git init -q
git -c user.email=eval@local -c user.name=eval add -A
git -c user.email=eval@local -c user.name=eval commit -q -m scaffold
