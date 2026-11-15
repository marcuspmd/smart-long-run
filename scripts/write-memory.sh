#!/usr/bin/env bash
# Quick entry writer for the smart-long-run project memory (wraps manage-memory.sh --add).
#
# Usage:
#   bash write-memory.sh --section "Project Commands" --entry "Tests: composer test (needs docker compose up -d db)"
#   bash write-memory.sh -s "Run History" -e "2026-11-15 · consignado-lib · DONE · .longrun/archive/20261115-1640-consignado-lib"

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec bash "$DIR/manage-memory.sh" --add "$@"
