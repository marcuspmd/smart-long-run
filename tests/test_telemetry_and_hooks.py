import json
import os
import subprocess
import sys
import unittest
from pathlib import Path

from helpers import SCRIPTS, T0, ProjectCase, minutes

import hook
import telemetry


class TelemetryTest(ProjectCase):
    def test_record_event_and_rationale(self):
        self.write_state(phase="contract")
        entry = telemetry.record_event(
            state_dir=self.state,
            event="gate_decision",
            decision="Adopt SQLite for testing",
            rationale="Eliminates external Docker dependencies",
            evidence="Docker daemon not running in container",
            metadata={"source": "grill-me"}
        )
        self.assertEqual(entry["event"], "gate_decision")
        self.assertEqual(entry["decision"], "Adopt SQLite for testing")
        self.assertEqual(entry["rationale"], "Eliminates external Docker dependencies")

        # Verify telemetry.jsonl
        telemetry_file = self.state / "telemetry.jsonl"
        self.assertTrue(telemetry_file.is_file())
        events = telemetry.read_events(self.state)
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0]["metadata"]["source"], "grill-me")

        # Verify LOG.md received the decision
        log_text = (self.state / "LOG.md").read_text(encoding="utf-8")
        self.assertIn("DECISION [gate_decision]: Adopt SQLite for testing", log_text)
        self.assertIn("Rationale: Eliminates external Docker dependencies", log_text)
        self.assertIn("Evidence: Docker daemon not running in container", log_text)

    def test_telemetry_cli(self):
        self.write_state(phase="execution")
        res = subprocess.run(
            [sys.executable, str(SCRIPTS / "telemetry.py"), str(self.state),
             "--event", "change_of_approach",
             "--decision", "Switch to regex parser",
             "--rationale", "AST parser choked on multiline templates",
             "--evidence", "SyntaxError on line 42",
             "--json"],
            capture_output=True,
            text=True
        )
        self.assertEqual(res.returncode, 0, res.stderr)
        data = json.loads(res.stdout)
        self.assertEqual(data["event"], "change_of_approach")
        self.assertEqual(data["decision"], "Switch to regex parser")

        # Verify listing decisions
        res_list = subprocess.run(
            [sys.executable, str(SCRIPTS / "telemetry.py"), str(self.state), "--decisions"],
            capture_output=True,
            text=True
        )
        self.assertEqual(res_list.returncode, 0)
        self.assertIn("Switch to regex parser", res_list.stdout)
        self.assertIn("AST parser choked on multiline templates", res_list.stdout)


class HooksTest(ProjectCase):
    def setUp(self):
        super().setUp()
        self.write_state(phase="contract")
        (self.root / ".ai").mkdir(parents=True, exist_ok=True)

    def test_post_grill_me_skill_hook(self):
        # Configure post_grill_me to invoke smart-plan-review
        cfg_content = "hooks:\n  post_grill_me: \"smart-plan-review\"\n"
        (self.root / ".ai" / "long-run.yml").write_text(cfg_content, encoding="utf-8")

        res = hook.run_hook("post_grill_me", self.state, reason="Validate plan after grill-me interview")
        self.assertEqual(res["status"], "invoke_skill")
        self.assertEqual(res["skill"], "smart-plan-review")
        self.assertIn("smart-plan-review", res["message"])

        # Check telemetry recorded the delegation
        events = telemetry.read_events(self.state)
        self.assertTrue(any(e["event"] == "hook_post_grill_me" for e in events))

    def test_command_hook_execution(self):
        # Configure a shell command hook
        cmd = f"echo 'validation_ok' > '{self.state}/validated.txt'"
        cfg_content = f"hooks:\n  pre_execution: \"{cmd}\"\n"
        (self.root / ".ai" / "long-run.yml").write_text(cfg_content, encoding="utf-8")

        res = hook.run_hook("pre_execution", self.state, reason="Pre-flight check")
        self.assertEqual(res["status"], "executed")
        self.assertEqual(res["exit_code"], 0)
        self.assertTrue((self.state / "validated.txt").is_file())
        self.assertIn("validation_ok", (self.state / "validated.txt").read_text())


class PerRunDirTest(ProjectCase):
    def test_multiple_parallel_runs_isolated(self):
        # Create two runs using new-run.sh
        res1 = subprocess.run(
            ["bash", str(SCRIPTS / "new-run.sh"), "task-alpha", "--lean"],
            cwd=str(self.root),
            capture_output=True,
            text=True
        )
        self.assertEqual(res1.returncode, 0, res1.stderr)

        res2 = subprocess.run(
            ["bash", str(SCRIPTS / "new-run.sh"), "task-beta", "--lean"],
            cwd=str(self.root),
            capture_output=True,
            text=True
        )
        self.assertEqual(res2.returncode, 0, res2.stderr)

        dir_alpha = self.root / ".longrun" / "task-alpha"
        dir_beta = self.root / ".longrun" / "task-beta"

        self.assertTrue((dir_alpha / "STATE.md").is_file())
        self.assertTrue((dir_beta / "STATE.md").is_file())

        # Modify alpha without affecting beta
        (dir_alpha / "STATE.md").write_text("run: task-alpha\nstatus: IN_PROGRESS\n", encoding="utf-8")
        (dir_beta / "STATE.md").write_text("run: task-beta\nstatus: DONE\n", encoding="utf-8")

        self.assertIn("task-alpha", (dir_alpha / "STATE.md").read_text())
        self.assertIn("task-beta", (dir_beta / "STATE.md").read_text())

        # status.py --all lists both runs
        res_status = subprocess.run(
            [sys.executable, str(SCRIPTS / "status.py"), "--all", "--json"],
            cwd=str(self.root),
            capture_output=True,
            text=True
        )
        self.assertEqual(res_status.returncode, 0, res_status.stderr)
        runs_data = json.loads(res_status.stdout)
        self.assertEqual(len(runs_data), 2)
        runs_names = {r["run"] for r in runs_data}
        self.assertEqual(runs_names, {"task-alpha", "task-beta"})


if __name__ == "__main__":
    unittest.main()
