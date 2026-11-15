"""Fixtures for the usage / hook tests: a temporary project with a state dir and fake Claude Code transcripts."""
import json
import os
import re
import shutil
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent.parent / "scripts"
sys.path.insert(0, str(SCRIPTS))

T0 = datetime(2026, 11, 15, 12, 0, tzinfo=timezone.utc)  # fixed reference time for every fixture


def iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def local(dt: datetime) -> str:
    return dt.astimezone().strftime("%Y-%m-%d %H:%M")


def user(dt):
    return {"type": "user", "timestamp": iso(dt), "message": {"role": "user", "content": "x"}}


def assistant(dt, mid, model="claude-sonnet-5-5", i=10, o=100, cw=1000, cr=5000):
    return {"type": "assistant", "timestamp": iso(dt),
            "message": {"id": mid, "model": model, "role": "assistant",
                        "usage": {"input_tokens": i, "output_tokens": o,
                                  "cache_creation_input_tokens": cw, "cache_read_input_tokens": cr}}}


STATE = """# State

run: fixture
phase: {phase}
status: {status}
mode: lean
verification_round: 0
max_rounds: 5
gate: approved
started: {started}
budget_time: {budget_time}
budget_tokens: {budget_tokens}
budget_since: {budget_since}
stop_reason: none
updated: {started}

## In progress
T1

## Next step
T2
"""


class ProjectCase(unittest.TestCase):
    """Temporary HOME / CLAUDE_CONFIG_DIR / project; no real config or transcript is touched."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="slr-test-"))
        self.home = self.tmp / "home"
        self.claude = self.tmp / "claude"
        self.root = self.tmp / "proj"
        self.state = self.root / ".longrun"
        for p in (self.home, self.claude, self.state):
            p.mkdir(parents=True)
        self._env = {k: os.environ.get(k) for k in ("HOME", "CLAUDE_CONFIG_DIR", "CLAUDE_CODE_SESSION_ID",
                                                     "CLAUDE_PROJECT_DIR", "LONGRUN_DIR")}
        os.environ["HOME"] = str(self.home)
        os.environ["CLAUDE_CONFIG_DIR"] = str(self.claude)
        for k in ("CLAUDE_CODE_SESSION_ID", "CLAUDE_PROJECT_DIR", "LONGRUN_DIR"):
            os.environ.pop(k, None)
        (self.state / "LOG.md").write_text("# Log\n", encoding="utf-8")
        (self.state / "DONE.md").write_text("# Done criteria\n\n- [ ] D1 (R1) — x | verify: true | attempts: 0\n",
                                            encoding="utf-8")

    def tearDown(self):
        for k, v in self._env.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
        shutil.rmtree(self.tmp, ignore_errors=True)

    def write_state(self, phase="execution", status="IN_PROGRESS", started=None, budget_time="none",
                    budget_tokens="none", budget_since=""):
        (self.state / "STATE.md").write_text(STATE.format(
            phase=phase, status=status, started=local(started or T0), budget_time=budget_time,
            budget_tokens=budget_tokens, budget_since=budget_since), encoding="utf-8")

    def project_dir(self) -> Path:
        pd = self.claude / "projects" / re.sub(r"[^A-Za-z0-9]", "-", str(self.root))
        pd.mkdir(parents=True, exist_ok=True)
        return pd

    def write_transcript(self, sid, entries, subagent=None, meta=None) -> Path:
        pd = self.project_dir()
        if subagent:
            f = pd / sid / "subagents" / f"agent-{subagent}.jsonl"
            f.parent.mkdir(parents=True, exist_ok=True)
            if meta:
                f.with_suffix(".meta.json").write_text(json.dumps(meta), encoding="utf-8")
        else:
            f = pd / f"{sid}.jsonl"
        with open(f, "a", encoding="utf-8") as fh:
            for e in entries:
                fh.write(json.dumps(e, separators=(",", ":")) + "\n")
        return f

    def register(self, *sids):
        (self.state / "usage.json").write_text(json.dumps({"sessions": [{"id": s} for s in sids], "phases": []}),
                                               encoding="utf-8")


def minutes(n):
    return timedelta(minutes=n)
