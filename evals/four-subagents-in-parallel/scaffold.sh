#!/usr/bin/env bash
set -eu
mkdir -p conversor tests .ai
: > conversor/__init__.py
: > tests/__init__.py
printf '# conversor\n\nConversores de unidade, só biblioteca padrão.\n' > README.md
cat > .ai/long-run.yml <<'YML'
language: "pt-BR"
mode: "lean"
limits:
  max_parallel_agents: 4
commands:
  test: "python3 -m unittest discover -s tests -t ."
YML
