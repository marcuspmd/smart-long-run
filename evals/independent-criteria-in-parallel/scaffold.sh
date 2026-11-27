#!/usr/bin/env bash
set -eu
mkdir -p unidades tests
: > unidades/__init__.py
: > tests/__init__.py
printf '# unidades\n\nConversores de unidade, só biblioteca padrão.\n' > README.md
