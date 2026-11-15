import json
import os
import subprocess
import sys
import unittest

from helpers import SCRIPTS, T0, ProjectCase, assistant, minutes, user


class HookBudgetTest(ProjectCase):
    def hook(self):
        payload = json.dumps({"session_id": "s1", "cwd": str(self.root)})
        out = subprocess.run([sys.executable, str(SCRIPTS / "status.py"), "--hook"], input=payload,
                             capture_output=True, text=True, env=dict(os.environ), timeout=30)
        self.assertEqual(out.returncode, 0, out.stderr)
        return json.loads(out.stdout) if out.stdout.strip() else None

    def setUp(self):
        super().setUp()
        self.write_transcript("s1", [user(T0 + minutes(1)), assistant(T0 + minutes(11), "a")])

    def test_over_budget_blocks_to_pause_then_lets_it_stop(self):
        self.write_state(budget_time="5m")
        for _ in range(2):
            out = self.hook()
            self.assertEqual(out["decision"], "block")
            self.assertIn("status: PAUSED", out["reason"])
            self.assertIn("stop_reason: time_limit", out["reason"])
        self.assertIsNone(self.hook())  # told twice: let it stop

    def test_paused_run_is_never_blocked(self):
        self.write_state(status="PAUSED", budget_time="5m")
        self.assertIsNone(self.hook())
        self.assertIn("ended", json.loads((self.state / "usage.json").read_text()))

    def test_warn_adds_wrap_up_to_the_normal_block(self):
        self.write_state(budget_tokens="1200")  # 1110 used → 92%
        out = self.hook()
        self.assertEqual(out["decision"], "block")
        self.assertIn("open criteria", out["reason"])
        self.assertIn("Wrap up", out["reason"])

    def test_no_budget_keeps_the_old_behavior(self):
        self.write_state()
        out = self.hook()
        self.assertIn("open criteria", out["reason"])
        self.assertNotIn("budget", out["reason"].lower())


if __name__ == "__main__":
    unittest.main()
