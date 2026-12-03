#!/usr/bin/env bash
# Manage project plan review memory: add, edit, remove, inspect stats, or compact.
# Works with Python 3 (prefer) or pure Bash/awk fallback (zero external dependencies).
#
# Usage:
#   bash manage-memory.sh --add --section "Architectural Decisions" --entry "ADR-004: Billing module handles all payment processing"
#   bash manage-memory.sh --remove "old rule text" [--section "Accepted Scope Patterns"]
#   bash manage-memory.sh --replace "old rule text" --with "new rule text" [--section "Architectural Decisions"]
#   bash manage-memory.sh --compact
#   bash manage-memory.sh --stats
#
# Default sections:
#   - Architectural Decisions
#   - Accepted Scope Patterns
#   - Known Existing Components
#   - Project Conventions & Constraints
#   - False Positives & Exceptions

set -euo pipefail

ROOT="${PWD}"
ACTION="add"
SECTION=""
ENTRY=""
FIND_TEXT=""
REPLACE_WITH=""
MEMORY_FILE=""
CONFIG_FILE=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --add|-a)             ACTION="add"; shift ;;
    --remove|-d|--delete) ACTION="remove"; FIND_TEXT="${2:-}"; shift 2 ;;
    --replace|-r|--edit)  ACTION="replace"; FIND_TEXT="${2:-}"; shift 2 ;;
    --with|-w)            REPLACE_WITH="${2:-}"; shift 2 ;;
    --compact|-c|--prune) ACTION="compact"; shift ;;
    --stats)              ACTION="stats"; shift ;;
    --section|-s)         SECTION="${2:-}"; shift 2 ;;
    --entry|-e)           ENTRY="${2:-}"; shift 2 ;;
    --file|-f)            MEMORY_FILE="${2:-}"; shift 2 ;;
    --config)             CONFIG_FILE="${2:-}"; shift 2 ;;
    *) shift ;;
  esac
done

if [ -n "$ENTRY" ] && [ "$ACTION" = "add" ]; then
  ACTION="add"
fi

# Resolve memory file path from config if not provided
if [ -z "$MEMORY_FILE" ]; then
  CANDIDATE_CONFIGS=()
  if [ -n "$CONFIG_FILE" ]; then
    CANDIDATE_CONFIGS+=("$CONFIG_FILE" "$ROOT/$CONFIG_FILE")
  fi
  CANDIDATE_CONFIGS+=("$ROOT/.ai/plan-review.yml" "$ROOT/.ai/plan.yml" "$ROOT/.ai/review.yml")

  for cfg in "${CANDIDATE_CONFIGS[@]}"; do
    if [ -f "$cfg" ]; then
      FOUND_CFG=$(grep -E '^\s*file:' "$cfg" | head -1 | sed 's/.*file:[[:space:]]*//' | sed 's/[[:space:]]*#.*//' | tr -d '"\047' | xargs 2>/dev/null || true)
      if [ -n "$FOUND_CFG" ]; then
        MEMORY_FILE="$FOUND_CFG"
        break
      fi
    fi
  done
fi
[ -z "$MEMORY_FILE" ] && MEMORY_FILE=".ai/plan-memory.md"

if [[ "$MEMORY_FILE" == /* ]]; then
  MEMORY_PATH="$MEMORY_FILE"
elif [[ "$MEMORY_FILE" == ~* ]]; then
  MEMORY_PATH="${MEMORY_FILE/#\~/$HOME}"
else
  MEMORY_PATH="$ROOT/$MEMORY_FILE"
fi

# Ensure memory file exists
if [ ! -f "$MEMORY_PATH" ]; then
  if [ "$ACTION" = "remove" ] || [ "$ACTION" = "replace" ] || [ "$ACTION" = "stats" ]; then
    echo "[manage-memory] Memory file not found at: $MEMORY_FILE"
    exit 0
  fi
  mkdir -p "$(dirname "$MEMORY_PATH")"
  cat > "$MEMORY_PATH" << 'TEMPLATE'
# Plan Review Memory

## Architectural Decisions

## Accepted Scope Patterns

## Known Existing Components

## Project Conventions & Constraints

## False Positives & Exceptions
TEMPLATE
  echo "[manage-memory] Initialized $MEMORY_FILE"
fi

# If python3 is available, use it for clean Markdown AST parsing and manipulation
if command -v python3 &>/dev/null; then
  python3 - "$MEMORY_PATH" "$ACTION" "$SECTION" "$ENTRY" "$FIND_TEXT" "$REPLACE_WITH" << 'PYEOF'
import sys

filepath     = sys.argv[1]
action       = sys.argv[2]
target_sec   = sys.argv[3].strip()
entry        = sys.argv[4].strip()
find_text    = sys.argv[5].strip()
replace_with = sys.argv[6].strip()

default_order = [
    "Architectural Decisions",
    "Accepted Scope Patterns",
    "Known Existing Components",
    "Project Conventions & Constraints",
    "False Positives & Exceptions"
]

def read_memory(path):
    with open(path, 'r', encoding='utf-8') as f:
        content = f.read()
    lines = content.splitlines()
    sections = {}
    current_sec = None
    header_lines = []

    for line in lines:
        stripped = line.strip()
        if stripped.startswith('## '):
            current_sec = stripped[3:].strip()
            if current_sec not in sections:
                sections[current_sec] = []
        elif current_sec is not None:
            if stripped:
                sections[current_sec].append(stripped)
        else:
            header_lines.append(line)
    return header_lines, sections

def write_memory(path, header_lines, sections):
    output = []
    top = '\n'.join(header_lines).strip()
    if top:
        output.append(top)
        output.append("")
    else:
        output.append("# Plan Review Memory")
        output.append("")

    seen = set()
    for sec in default_order:
        seen.add(sec)
        output.append(f"## {sec}")
        output.append("")
        for item in sections.get(sec, []):
            output.append(item)
        output.append("")

    for sec, items in sections.items():
        if sec not in seen:
            output.append(f"## {sec}")
            output.append("")
            for item in items:
                output.append(item)
            output.append("")

    with open(path, 'w', encoding='utf-8') as f:
        f.write('\n'.join(output).strip() + '\n')

header, sections = read_memory(filepath)

def normalize_entry(text):
    text = text.strip()
    if not text.startswith('- '):
        text = f"- {text}"
    return text

if action == "add":
    if not entry:
        print("[manage-memory] Error: --entry required for add action", file=sys.stderr)
        sys.exit(1)
    if not target_sec:
        target_sec = "Accepted Scope Patterns"

    # Match section case-insensitively
    matched_sec = None
    for k in sections:
        if k.lower() == target_sec.lower():
            matched_sec = k
            break
    if not matched_sec:
        for k in default_order:
            if k.lower() == target_sec.lower():
                matched_sec = k
                break
    if not matched_sec:
        matched_sec = target_sec

    if matched_sec not in sections:
        sections[matched_sec] = []

    formatted = normalize_entry(entry)
    if formatted not in sections[matched_sec]:
        sections[matched_sec].append(formatted)
        write_memory(filepath, header, sections)
        print(f"[manage-memory] Added to [{matched_sec}]: {formatted}")
    else:
        print(f"[manage-memory] Entry already exists in [{matched_sec}], skipping.")

elif action == "remove":
    if not find_text:
        print("[manage-memory] Error: find text required for remove action", file=sys.stderr)
        sys.exit(1)
    removed = 0
    for sec, items in sections.items():
        if target_sec and sec.lower() != target_sec.lower():
            continue
        new_items = []
        for it in items:
            if find_text.lower() in it.lower():
                removed += 1
                print(f"[manage-memory] Removed from [{sec}]: {it}")
            else:
                new_items.append(it)
        sections[sec] = new_items

    if removed > 0:
        write_memory(filepath, header, sections)
        print(f"[manage-memory] Total removed: {removed}")
    else:
        print(f"[manage-memory] No entry matching '{find_text}' found.")

elif action == "replace":
    if not find_text or not replace_with:
        print("[manage-memory] Error: find text and --with replacement required", file=sys.stderr)
        sys.exit(1)
    replaced = 0
    formatted_replacement = normalize_entry(replace_with)
    for sec, items in sections.items():
        if target_sec and sec.lower() != target_sec.lower():
            continue
        new_items = []
        for it in items:
            if find_text.lower() in it.lower():
                replaced += 1
                new_items.append(formatted_replacement)
                print(f"[manage-memory] Replaced in [{sec}]:\n  Old: {it}\n  New: {formatted_replacement}")
            else:
                new_items.append(it)
        sections[sec] = new_items

    if replaced > 0:
        write_memory(filepath, header, sections)
        print(f"[manage-memory] Total replaced: {replaced}")
    else:
        print(f"[manage-memory] No entry matching '{find_text}' found.")

elif action == "compact":
    total_before = sum(len(v) for v in sections.values())
    for sec in list(sections.keys()):
        seen = set()
        deduped = []
        for item in sections[sec]:
            clean = item.strip()
            if clean and clean not in seen:
                seen.add(clean)
                deduped.append(clean)
        sections[sec] = deduped
    total_after = sum(len(v) for v in sections.values())
    write_memory(filepath, header, sections)
    print(f"[manage-memory] Memory compacted: {total_before} -> {total_after} entries (pruned {total_before - total_after} duplicates).")

elif action == "stats":
    print(f"Plan Review Memory: {filepath}")
    total = 0
    for sec in default_order:
        cnt = len(sections.get(sec, []))
        total += cnt
        print(f"  {sec}: {cnt} entries")
    for sec, items in sections.items():
        if sec not in default_order:
            cnt = len(items)
            total += cnt
            print(f"  {sec} (custom): {cnt} entries")
    print(f"Total rules/entries: {total}")

PYEOF
  exit 0
fi

# Fallback: Bash/awk implementation if python3 is unavailable
echo "[manage-memory] Python 3 not detected, running in bash fallback mode."
if [ "$ACTION" = "add" ]; then
  [ -z "$SECTION" ] && SECTION="Accepted Scope Patterns"
  [ -z "$ENTRY" ] && { echo "Error: --entry required" >&2; exit 1; }
  [[ "$ENTRY" != -* ]] && ENTRY="- $ENTRY"
  echo "$ENTRY" >> "$MEMORY_PATH"
  echo "[manage-memory] Appended entry to $MEMORY_FILE"
elif [ "$ACTION" = "stats" ]; then
  wc -l "$MEMORY_PATH"
fi

