#!/usr/bin/env bash
# Quick entry writer for plan review memory.
# Wraps manage-memory.sh --add
#
# Usage:
#   bash write-memory.sh --section "Architectural Decisions" --entry "ADR-005: Use local billing event bus"
#   bash write-memory.sh -s "Accepted Scope Patterns" -e "Allow R2 interfaces for PaymentGateway adapters"

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec bash "$DIR/manage-memory.sh" --add "$@"

