"""init.sh, env.py (environment adapter), install-commands.sh, new-run.sh mode and hook.py root resolution."""
import os
import subprocess
import sys
import unittest

from helpers import SCRIPTS, ProjectCase

import config_get
import env
import hook

CLEAN_ENV_KEYS = ("CLAUDECODE", "CLAUDE_CODE_SESSION_ID", "CLAUDE_PROJECT_DIR", "GEMINI_CLI", "LONGRUN_ENV")


class ScriptCase(ProjectCase):
    def run_sh(self, script, *args, extra_env=None):
        e = {k: v for k, v in os.environ.items() if k not in CLEAN_ENV_KEYS}
        e.update(extra_env or {})
        return subprocess.run(["bash", str(SCRIPTS / script), *args], cwd=self.root, env=e,
                              capture_output=True, text=True)

    def cfg(self, key):
        return config_get.get(key, self.root)

    def read(self, rel):
        return (self.root / rel).read_text(encoding="utf-8")


class InitTest(ScriptCase):
    def test_claude_code_full_options(self):
        (self.root / "package.json").write_text('{"scripts":{"test":"vitest","lint":"eslint ."}}')
        r = self.run_sh("init.sh", "--defaults", "--env", "claude-code", "--hooks", "review", "--language", "en",
                        "--mode", "lean", "--budget-time", "3h", "--budget-tokens", "5M", "--unversioned",
                        "--criterion", 'No new "TODO"', "--no-auto-memory")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertNotIn("{{", self.read(".ai/long-run.yml"))
        self.assertEqual(self.cfg("environment"), "claude-code")
        self.assertEqual([self.cfg(f"models.{c}") for c in env.CLASSES],
                         ["haiku", "haiku", "sonnet", "opus", "opus"])
        self.assertEqual(self.cfg("hooks.post_grill_me"), "smart-plan-review")
        self.assertEqual(self.cfg("hooks.post_plan"), "smart-plan-review")
        self.assertEqual(self.cfg("hooks.post_verification"), "smart-code-review")
        self.assertIsNone(config_get.lookup(config_get.parse(self.read(".ai/long-run.yml")), "hooks.telemetry"))
        self.assertEqual(self.cfg("limits.max_duration"), "3h")
        self.assertEqual(self.cfg("limits.max_tokens"), "5M")
        self.assertEqual(self.cfg("state.versioned"), "false")
        self.assertEqual(self.cfg("memory.auto_update"), "false")
        self.assertEqual(self.cfg("always_criteria"), ['No new "TODO"'])
        self.assertEqual(self.cfg("mode"), "lean")
        self.assertIn(".longrun/", self.read(".gitignore").splitlines())
        self.assertIn("test: `npm test` (detected by init)", self.read(".ai/long-run-memory.md"))
        self.assertIn("install-commands.sh", r.stdout)

    def test_gemini_and_defaults(self):
        r = self.run_sh("init.sh", "--defaults", "--env", "gemini-cli")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(self.cfg("models.explore"), "flash-lite")
        self.assertEqual(self.cfg("models.verifier"), "pro")
        self.assertEqual(self.cfg("hooks.post_plan"), None)  # empty → not configured
        self.assertEqual(self.cfg("state.versioned"), "true")
        self.assertFalse((self.root / ".gitignore").exists())

    def test_env_defaults_to_detection(self):
        r = self.run_sh("init.sh", "--defaults", extra_env={"CLAUDECODE": "1"})
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(self.cfg("environment"), "claude-code")
        self.assertEqual(self.cfg("models.implement"), "sonnet")

    def test_bad_arguments(self):
        for args in (["--defaults", "--language"], ["--defaults", "--env", "--force"], ["--bogus"],
                     ["--defaults", "--env", "vscode"], ["--defaults", "--hooks", "all"]):
            r = self.run_sh("init.sh", *args)
            self.assertEqual(r.returncode, 1, args)
            self.assertIn("[init]", r.stderr, args)
        self.assertFalse((self.root / ".ai/long-run.yml").exists())

    def test_force_reseeds_detected_commands(self):
        (self.root / "package.json").write_text('{"scripts":{"test":"x","lint":"y"}}')
        self.run_sh("init.sh", "--defaults")
        (self.root / "package.json").write_text('{"scripts":{"test":"x"}}')
        self.run_sh("init.sh", "--defaults", "--force", "--unversioned")
        self.run_sh("init.sh", "--defaults", "--force", "--unversioned")
        mem = self.read(".ai/long-run-memory.md")
        self.assertIn("test: `npm test`", mem)
        self.assertNotIn("lint:", mem)
        self.assertEqual(self.read(".gitignore").splitlines().count(".longrun/"), 1)

    def test_detect_prints_environment(self):
        r = self.run_sh("init.sh", "--detect", extra_env={"GEMINI_CLI": "1"})
        self.assertIn("environment: gemini-cli", r.stdout)


class EnvTest(ScriptCase):
    def test_detect(self):
        self.assertEqual(env.detect({"CLAUDECODE": "1"})[0], "claude-code")
        self.assertEqual(env.detect({"GEMINI_CLI": "1"})[0], "gemini-cli")
        # an installed Antigravity CLI exports ANTIGRAVITY_* everywhere: not a signal
        self.assertEqual(env.detect({"ANTIGRAVITY_CLI_ALIAS": "agy"})[0], "other")
        self.assertEqual(env.detect({})[0], "other")

    def test_longrun_env_and_config_win(self):
        self.assertEqual(env.resolve_environment(self.root, {"LONGRUN_ENV": "antigravity", "CLAUDECODE": "1"})[0],
                         "antigravity")
        (self.root / ".ai").mkdir()
        (self.root / ".ai/long-run.yml").write_text('environment: "antigravity"\n')
        self.assertEqual(env.resolve_environment(self.root, {"CLAUDECODE": "1"})[0], "antigravity")

    def test_adapters_native_only_in_antigravity(self):
        info = env.describe(self.root, {"LONGRUN_ENV": "antigravity"})
        self.assertEqual(info["goal"]["use"], "native")
        self.assertEqual(info["grill_me"]["use"], "native")
        self.assertEqual(info["models"]["explore"]["pass"], "flash_lite")
        for e in ("claude-code", "gemini-cli", "other"):
            info = env.describe(self.root, {"LONGRUN_ENV": e})
            self.assertEqual(info["goal"]["use"], "skill", e)
            self.assertIn("references/grill-me.md", info["grill_me"]["how"], e)

    def test_adapter_override(self):
        (self.root / ".ai").mkdir()
        (self.root / ".ai/long-run.yml").write_text('adapters:\n  goal: "native"\n  grill_me: "skill"\n')
        info = env.describe(self.root, {"LONGRUN_ENV": "gemini-cli"})
        self.assertEqual(info["goal"]["use"], "native")
        info = env.describe(self.root, {"LONGRUN_ENV": "antigravity"})
        self.assertEqual(info["grill_me"]["use"], "skill")

    def test_model_mismatch_warning(self):
        (self.root / ".ai").mkdir()
        (self.root / ".ai/long-run.yml").write_text('models:\n  explore: "flash-lite"\n')
        self.assertTrue(env.describe(self.root, {"LONGRUN_ENV": "claude-code"})["warnings"])
        self.assertFalse(env.describe(self.root, {"LONGRUN_ENV": "gemini-cli"})["warnings"])
        self.assertEqual(env.describe(self.root, {"LONGRUN_ENV": "claude-code"})["models"]["verifier"]["pass"],
                         "opus")  # unset classes fall back to the environment default


class InstallCommandsTest(ScriptCase):
    def test_claude_code_install_keep_foreign_uninstall(self):
        cmds = self.root / ".claude/commands"
        cmds.mkdir(parents=True)
        (cmds / "grill-me.md").write_text("mine\n")
        r = self.run_sh("install-commands.sh", "--env", "claude-code")
        self.assertEqual(r.returncode, 0, r.stderr)
        goal = (cmds / "goal.md").read_text()
        self.assertIn("references/goal.md", goal)
        self.assertIn("$ARGUMENTS", goal)
        self.assertEqual((cmds / "grill-me.md").read_text(), "mine\n")
        self.assertIn("not ours", r.stdout)
        self.assertIn(".claude/commands/goal.md", env.describe(self.root, {"LONGRUN_ENV": "claude-code"})["goal"]["how"])
        self.run_sh("install-commands.sh", "--env", "claude-code", "--uninstall")
        self.assertFalse((cmds / "goal.md").exists())
        self.assertTrue((cmds / "grill-me.md").exists())

    def test_gemini_toml(self):
        r = self.run_sh("install-commands.sh", "--env", "gemini-cli")
        self.assertEqual(r.returncode, 0, r.stderr)
        t = (self.root / ".gemini/commands/grill-me.toml").read_text()
        self.assertIn('prompt = """', t)
        self.assertIn("{{args}}", t)
        self.assertIn("references/grill-me.md", t)

    def test_antigravity_is_native(self):
        r = self.run_sh("install-commands.sh", "--env", "antigravity")
        self.assertEqual(r.returncode, 0)
        self.assertIn("native", r.stdout)
        self.assertFalse((self.root / ".claude").exists())


class NewRunModeTest(ScriptCase):
    def setUp(self):
        super().setUp()
        (self.state / "LOG.md").unlink()
        (self.state / "DONE.md").unlink()

    def write_cfg(self, text):
        (self.root / ".ai").mkdir(exist_ok=True)
        (self.root / ".ai/long-run.yml").write_text(text)

    def test_auto_is_lean_full_is_full_flag_wins(self):
        self.write_cfg('mode: "auto"\n')
        self.assertEqual(self.run_sh("new-run.sh", "a").returncode, 0)
        self.assertFalse((self.state / "a/PLAN.md").exists())
        self.assertIn("mode: lean", (self.state / "a/STATE.md").read_text())
        self.assertEqual(self.run_sh("new-run.sh", "b", "--full").returncode, 0)
        self.assertTrue((self.state / "b/PLAN.md").exists())
        self.write_cfg('mode: "full"\n')
        self.run_sh("new-run.sh", "c")
        self.assertTrue((self.state / "c/PLAN.md").exists())
        self.run_sh("new-run.sh", "d", "--lean")
        self.assertFalse((self.state / "d/PLAN.md").exists())


class HookRootTest(ScriptCase):
    def test_per_run_dir_reads_project_config(self):
        """Regression: hooks were never found for .longrun/<slug> (the default layout)."""
        (self.root / ".ai").mkdir()
        (self.root / ".ai/long-run.yml").write_text(
            'hooks:\n  post_grill_me: "smart-plan-review"\n  pre_execution: "echo ok > hook-ran.txt"\n')
        run = self.state / "demo"
        run.mkdir()
        (self.state / "current").write_text("demo\n")
        self.assertEqual(hook.run_hook("post_grill_me", run)["status"], "invoke_skill")
        res = hook.run_hook("pre_execution", run)
        self.assertEqual(res["status"], "executed")
        self.assertEqual(res["exit_code"], 0)
        self.assertTrue((self.root / "hook-ran.txt").exists())  # ran from the project root

    def test_project_root(self):
        run = self.state / "demo"
        run.mkdir()
        (self.state / "current").write_text("demo\n")
        (self.home / ".ai").mkdir()  # global config dir must not be taken as the project
        self.assertEqual(config_get.project_root(run), self.root.resolve())
        self.assertEqual(config_get.project_root(self.state), self.root.resolve())
        (self.root / ".ai").mkdir()
        self.assertEqual(config_get.project_root(run), self.root.resolve())

    def test_no_telemetry_hook(self):
        self.assertNotIn("telemetry", hook.KNOWN_HOOKS)


if __name__ == "__main__":
    unittest.main()
