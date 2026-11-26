#!/usr/bin/env python3
"""Telemetry and decision recording for smart-long-run.

Records structured lifecycle events, decisions, rationales, and evidence
to <state_dir>/telemetry.jsonl and optionally appends to LOG.md.

Usage:
  # Record a decision with its rationale and evidence:
  python3 telemetry.py <dir> --event decision --decision "Use SQLite" --rationale "No external dependency" --evidence "..."

  # Record a gate decision:
  python3 telemetry.py <dir> --event gate_decision --decision "Approved with 3h budget" --rationale "User accepted"

  # List all telemetry events:
  python3 telemetry.py <dir> --list

  # List decisions only:
  python3 telemetry.py <dir> --decisions
"""
import argparse
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

# Add scripts directory to path for config and status imports
sys.path.insert(0, str(Path(__file__).resolve().parent))


def iso_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ")


def read_run_info(state_dir: Path) -> tuple:
    """Extract (run_slug, phase) from STATE.md if available."""
    run_slug, phase = "unknown", "unknown"
    state_file = state_dir / "STATE.md"
    if state_file.is_file():
        try:
            for line in state_file.read_text(encoding="utf-8").splitlines():
                if line.startswith("run:"):
                    run_slug = line.split(":", 1)[1].strip()
                elif line.startswith("phase:"):
                    phase = line.split(":", 1)[1].strip()
        except Exception:
            pass
    return run_slug, phase


def record_event(state_dir: Path, event: str, decision: str = None, rationale: str = None,
                 evidence: str = None, metadata: dict = None, log_to_md: bool = True) -> dict:
    """Appends an event to <state_dir>/telemetry.jsonl and optionally LOG.md."""
    state_dir = Path(state_dir).resolve()
    state_dir.mkdir(parents=True, exist_ok=True)
    telemetry_file = state_dir / "telemetry.jsonl"
    log_file = state_dir / "LOG.md"

    run_slug, phase = read_run_info(state_dir)
    now = iso_now()

    entry = {
        "timestamp": now,
        "run": run_slug,
        "phase": phase,
        "event": event,
        "decision": decision or "",
        "rationale": rationale or "",
        "evidence": evidence or "",
        "metadata": metadata or {}
    }

    with open(telemetry_file, "a", encoding="utf-8") as f:
        f.write(json.dumps(entry, ensure_ascii=False) + "\n")

    if log_to_md and decision:
        date_str = datetime.now().astimezone().strftime("%Y-%m-%d %H:%M")
        title = f"DECISION [{event}]" if event else "DECISION"
        lines = [f"\n## {date_str} — {title}: {decision}\n"]
        if rationale:
            lines.append(f"Rationale: {rationale}\n")
        if evidence:
            lines.append(f"Evidence: {evidence}\n")
        try:
            with open(log_file, "a", encoding="utf-8") as f:
                f.write("".join(lines))
        except Exception:
            pass

    return entry


def read_events(state_dir: Path) -> list:
    state_dir = Path(state_dir).resolve()
    telemetry_file = state_dir / "telemetry.jsonl"
    if not telemetry_file.is_file():
        return []
    events = []
    with open(telemetry_file, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                try:
                    events.append(json.loads(line))
                except json.JSONDecodeError:
                    continue
    return events


def format_human(events: list, decisions_only: bool = False) -> str:
    if not events:
        return "No telemetry events recorded."
    out = []
    for e in events:
        if decisions_only and not e.get("decision"):
            continue
        ts = e.get("timestamp", "")[:19].replace("T", " ")
        ev = e.get("event", "event")
        phase = e.get("phase", "")
        dec = e.get("decision", "")
        rat = e.get("rationale", "")
        evi = e.get("evidence", "")

        header = f"[{ts}] ({phase}) {ev.upper()}"
        if dec:
            header += f" -> {dec}"
        out.append(header)
        if rat:
            out.append(f"  Rationale: {rat}")
        if evi:
            out.append(f"  Evidence:  {evi}")
    return "\n".join(out) if out else "No matching decisions found."


def main():
    parser = argparse.ArgumentParser(description="smart-long-run telemetry and decision logger")
    parser.add_argument("state_dir", nargs="?", default=".", help="State directory (.longrun or .longrun/<slug>)")
    parser.add_argument("--event", "-e", default="decision", help="Event name (e.g. decision, gate, rework, hook)")
    parser.add_argument("--decision", "-d", help="What was decided")
    parser.add_argument("--rationale", "-r", help="Why this decision was made")
    parser.add_argument("--evidence", help="Evidence or data supporting this decision")
    parser.add_argument("--meta", nargs="*", help="Key=value metadata pairs")
    parser.add_argument("--no-log", action="store_true", help="Do not write to LOG.md")
    parser.add_argument("--list", "-l", action="store_true", help="List all events")
    parser.add_argument("--decisions", action="store_true", help="List decisions and rationales")
    parser.add_argument("--json", action="store_true", help="Output JSON")

    args = parser.parse_args()

    # Resolve state dir if generic
    from status import find_state_dir
    resolved = find_state_dir(Path(args.state_dir)) or Path(args.state_dir)

    if args.list or args.decisions:
        events = read_events(resolved)
        if args.json:
            print(json.dumps(events, ensure_ascii=False, indent=2))
        else:
            print(format_human(events, decisions_only=args.decisions))
        return 0

    if args.decision or args.event:
        metadata = {}
        if args.meta:
            for m in args.meta:
                if "=" in m:
                    k, v = m.split("=", 1)
                    metadata[k.strip()] = v.strip()

        entry = record_event(
            state_dir=resolved,
            event=args.event,
            decision=args.decision,
            rationale=args.rationale,
            evidence=args.evidence,
            metadata=metadata,
            log_to_md=not args.no_log
        )
        if args.json:
            print(json.dumps(entry, ensure_ascii=False))
        else:
            print(f"[telemetry] Recorded {entry['event']} in {resolved}/telemetry.jsonl")
        return 0

    parser.print_help()
    return 1


if __name__ == "__main__":
    sys.exit(main())
