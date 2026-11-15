import json
import unittest
from datetime import datetime

from helpers import T0, ProjectCase, assistant, minutes, user

import usage


class ParseTest(unittest.TestCase):
    def test_durations(self):
        self.assertEqual(usage.parse_duration("90m"), 5400)
        self.assertEqual(usage.parse_duration("3h"), 10800)
        self.assertEqual(usage.parse_duration("1h30m"), 5400)
        self.assertEqual(usage.parse_duration("45"), 2700)  # bare number = minutes
        for none in ("", "none", "0", None, "nonsense"):
            self.assertIsNone(usage.parse_duration(none))

    def test_tokens(self):
        self.assertEqual(usage.parse_tokens("5M"), 5_000_000)
        self.assertEqual(usage.parse_tokens("500k"), 500_000)
        self.assertEqual(usage.parse_tokens("1.5m"), 1_500_000)
        self.assertEqual(usage.parse_tokens("2_000_000"), 2_000_000)
        for none in ("", "none", "0", None, "lots"):
            self.assertIsNone(usage.parse_tokens(none))

    def test_format(self):
        self.assertEqual(usage.fmt_tok(950), "950")
        self.assertEqual(usage.fmt_tok(12_340), "12.3k")
        self.assertEqual(usage.fmt_tok(1_900_000), "1.9M")
        self.assertEqual(usage.fmt_dur(130 * 60), "2h10")
        self.assertEqual(usage.fmt_dur(45 * 60), "45m")


class MeasureTest(ProjectCase):
    def test_dedupes_messages_and_excludes_cache_reads(self):
        self.write_state()
        a = assistant(T0 + minutes(1), "m1", i=10, o=100, cw=1000, cr=5000)
        self.write_transcript("s1", [user(T0 + minutes(0.5)), a, a, a])  # one message, three content blocks
        self.register("s1")
        r = usage.measure(self.state)
        self.assertEqual(r["source"], "transcripts")
        self.assertEqual(r["tokens"], 1110)  # input + output + cache writes, once
        self.assertEqual(r["cache_read"], 5000)
        self.assertEqual(r["by_model"]["claude-sonnet-5-5"]["tokens"], 1110)

    def test_only_counts_since_started(self):
        self.write_state(started=T0)
        self.write_transcript("s1", [assistant(T0 - minutes(30), "old", o=9999),
                                     user(T0 + minutes(1)), assistant(T0 + minutes(2), "new", o=100, cw=0, i=0)])
        self.register("s1")
        self.assertEqual(usage.measure(self.state)["tokens"], 100)

    def test_active_time_drops_idle_gaps(self):
        self.write_state()
        evs = [user(T0 + minutes(1)), assistant(T0 + minutes(6), "a"),     # 5 min of work
               user(T0 + minutes(46)), assistant(T0 + minutes(51), "b")]   # 40 min idle, then 5 min
        self.write_transcript("s1", evs)
        self.register("s1")
        self.assertAlmostEqual(usage.measure(self.state)["active_s"], 600, delta=1)

    def test_subagents_are_counted_and_listed(self):
        self.write_state()
        self.write_transcript("s1", [user(T0 + minutes(1)), assistant(T0 + minutes(2), "main", model="claude-opus-5-5")])
        self.write_transcript("s1", [user(T0 + minutes(2)), assistant(T0 + minutes(5), "sub", model="claude-haiku-5-5",
                                                                      i=0, o=50, cw=0)],
                              subagent="abc", meta={"agentType": "Explore", "description": "map module"})
        self.register("s1")
        r = usage.measure(self.state)
        self.assertEqual(r["tokens"], 1110 + 50)
        self.assertEqual(r["main_tokens"], 1110)
        self.assertEqual(len(r["subagents"]), 1)
        s = r["subagents"][0]
        self.assertEqual((s["description"], s["type"], s["model"], s["tokens"]),
                         ("map module", "Explore", "claude-haiku-5-5", 50))
        self.assertAlmostEqual(s["duration_s"], 180, delta=1)
        self.assertIn("| map module | Explore | claude-haiku-5-5 | 50 | 3m |", usage.markdown(r))

    def test_unregistered_sessions_fall_back_to_project_folder(self):
        self.write_state()
        self.write_transcript("s9", [user(T0 + minutes(1)), assistant(T0 + minutes(2), "x")])
        self.assertEqual(usage.measure(self.state)["tokens"], 1110)

    def test_no_transcripts_uses_wall_clock(self):
        self.write_state(started=datetime.now().astimezone() - minutes(30), budget_time="1h", budget_tokens="1M")
        r = usage.measure(self.state)
        self.assertEqual(r["source"], "clock")
        self.assertIsNone(r["tokens"])
        self.assertAlmostEqual(r["active_s"], 1800, delta=90)
        self.assertEqual(r["budget"]["status"], "OK")  # token limit cannot be enforced, time can
        self.assertIn("not enforceable", usage.budget_line(r))


class BudgetTest(ProjectCase):
    def run_with(self, **state):
        self.write_state(**state)
        self.write_transcript("s1", [user(T0 + minutes(1)), assistant(T0 + minutes(11), "a", i=0, o=0, cw=1000)])
        self.register("s1")
        return usage.measure(self.state)["budget"]

    def test_thresholds(self):
        self.assertEqual(self.run_with()["status"], "NONE")
        self.assertEqual(self.run_with(budget_tokens="2000")["status"], "OK")
        self.assertEqual(self.run_with(budget_tokens="1100")["status"], "WARN")    # 91%
        b = self.run_with(budget_tokens="900")
        self.assertEqual((b["status"], b["reason"]), ("EXCEEDED", "token_limit"))
        b = self.run_with(budget_time="5m")                                         # 10 min used
        self.assertEqual((b["status"], b["reason"]), ("EXCEEDED", "time_limit"))

    def test_budget_since_opens_a_new_window(self):
        self.write_state(budget_tokens="1500", budget_since=(T0 + minutes(20)).astimezone().strftime("%Y-%m-%d %H:%M"))
        self.write_transcript("s1", [user(T0 + minutes(1)), assistant(T0 + minutes(2), "before", i=0, o=0, cw=1000),
                                     user(T0 + minutes(21)), assistant(T0 + minutes(22), "after", i=0, o=0, cw=500)])
        self.register("s1")
        r = usage.measure(self.state)
        self.assertEqual(r["tokens"], 1500)            # whole run
        self.assertEqual(r["window"]["tokens"], 500)   # since the resume
        self.assertEqual(r["budget"]["status"], "OK")

    def test_config_default_when_state_has_no_budget_keys(self):
        (self.root / ".ai").mkdir()
        (self.root / ".ai" / "long-run.yml").write_text("limits:\n  max_tokens: \"1k\"\n", encoding="utf-8")
        self.write_state()
        st = (self.state / "STATE.md").read_text().replace("budget_tokens: none\n", "")
        (self.state / "STATE.md").write_text(st)
        self.write_transcript("s1", [user(T0 + minutes(1)), assistant(T0 + minutes(2), "a")])
        self.register("s1")
        self.assertEqual(usage.measure(self.state)["budget"]["status"], "EXCEEDED")


class CheckpointTest(ProjectCase):
    def test_phase_snapshots_session_registration_and_log(self):
        self.write_state(phase="contract", budget_tokens="2000")
        f = self.write_transcript("s1", [user(T0 + minutes(1)), assistant(T0 + minutes(2), "a")])
        usage.checkpoint(self.state, sid="s1")
        meta = json.loads((self.state / "usage.json").read_text())
        self.assertEqual([s["id"] for s in meta["sessions"]], ["s1"])
        self.assertEqual([p["phase"] for p in meta["phases"]], ["contract"])

        self.write_state(phase="execution", budget_tokens="2000")
        usage.checkpoint(self.state, sid="s1")  # phase changed → snapshot, then the work of the new phase
        with open(f, "a") as fh:
            fh.write(json.dumps(user(T0 + minutes(3))) + "\n" + json.dumps(assistant(T0 + minutes(4), "b")) + "\n")
        r = usage.checkpoint(self.state, sid="s1")
        self.assertEqual([(p["phase"], p["tokens"]) for p in r["phases"]], [("contract", 1110), ("execution", 1110)])
        log = (self.state / "LOG.md").read_text()
        self.assertIn("usage: contract → execution", log)
        self.assertIn("BUDGET EXCEEDED", log)
        usage.checkpoint(self.state, sid="s1")  # same status again: logged only once
        self.assertEqual((self.state / "LOG.md").read_text().count("BUDGET EXCEEDED"), 1)

    def test_finished_run_stops_counting(self):
        self.write_state(status="DONE")
        f = self.write_transcript("s1", [user(T0 + minutes(1)), assistant(T0 + minutes(2), "a")])
        usage.checkpoint(self.state, sid="s1")
        meta = json.loads((self.state / "usage.json").read_text())
        meta["ended"] = (T0 + minutes(3)).isoformat()
        (self.state / "usage.json").write_text(json.dumps(meta))
        with open(f, "a") as fh:  # unrelated work in the same session after the run ended
            fh.write(json.dumps(assistant(T0 + minutes(10), "later", o=7777)) + "\n")
        self.assertEqual(usage.measure(self.state)["tokens"], 1110)


if __name__ == "__main__":
    unittest.main()
