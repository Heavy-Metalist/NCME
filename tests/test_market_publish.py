import json
import os
import shutil
import subprocess
import tempfile
import textwrap
import time
import unittest
from pathlib import Path

from market_publish import needs_publish
from test_market import SECRET, feed


ROOT = Path(__file__).resolve().parents[1]
WORKFLOW = (ROOT / ".github/workflows/market-sync.yml").read_text()


class PublicationTests(unittest.TestCase):
    def test_heartbeat_and_key_order(self):
        before = {"generated": 1000, "summary": {"a": 1, "b": 2}}
        after = {"summary": {"b": 2, "a": 1}, "generated": 2000}
        self.assertFalse(needs_publish(before, before))
        self.assertFalse(needs_publish(before, after))

    def test_utc_rollover_refreshes_chart_ranges(self):
        self.assertTrue(needs_publish({"generated": 86_399_999}, {"generated": 86_400_000}))

    def test_same_timestamp_correction(self):
        before = {"generated": 1000, "history": {"item": [{"price": 1}]}}
        after = {"generated": 1000, "history": {"item": [{"price": 2}]}}
        self.assertTrue(needs_publish(before, after))

    def test_workflow_gates(self):
        self.assertIn("  workflow_dispatch:", WORKFLOW)
        self.assertIn("    - cron: '7,22,37,52 * * * *'", WORKFLOW)
        self.assertIn("    if: github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main'\n", WORKFLOW)
        self.assertIn("  group: ncme-market-sync\n  cancel-in-progress: false", WORKFLOW)
        self.assertIn("      publish: ${{ steps.market.outputs.publish }}", WORKFLOW)
        self.assertEqual(WORKFLOW.count("if: steps.market.outputs.publish == 'true'"), 2)
        self.assertIn("    needs: sync-market\n    if: needs.sync-market.outputs.publish == 'true'", WORKFLOW)
        self.assertNotIn("contents: write", WORKFLOW)

    def test_offline_build_step(self):
        # Exercise the actual workflow commands with local fixtures in place of HTTP.
        step = WORKFLOW.split("id: market\n", 1)[1].split("run: |\n", 1)[1]
        script = textwrap.dedent(step.split("\n      - name:", 1)[0])
        fake_download = """
        curl() {
          case "${!#}" in
            *github.io*) cp baseline.json "${@: -2:1}" ;;
            *settlers-mc.org*) cp fixture.json "${@: -2:1}" ;;
            *) return 1 ;;
          esac
        }
        """
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for name in ("market_engine.py", "market_input.py", "market_publish.py", "public_items.json"):
                shutil.copy(ROOT / name, root)
            source = root / "fixture.json"
            baseline = root / "baseline.json"
            output = root / "outputs"
            now = time.time_ns() // 1_000_000
            source.write_text(json.dumps(feed(now)))
            baseline.write_text(json.dumps({
                "generated": now - 1,
                "summary": {"registered_items": 12, "total_transactions": 24, "transactions_7d": 3},
            }))

            def run(expected, force="false"):
                output.write_text("")
                env = dict(os.environ, GITHUB_OUTPUT=str(output), FORCE_DEPLOY=force,
                           TMPDIR=str(root))
                result = subprocess.run(["bash", "-c", fake_download + script], cwd=root,
                                        env=env, capture_output=True, text=True)
                self.assertNotIn(SECRET, result.stdout + result.stderr)
                self.assertEqual(result.returncode == 0, expected is not None, result.stderr)
                self.assertEqual(output.read_text(), expected or "")
                self.assertEqual(list(root.glob("tmp.*")), [])

            run("publish=true\n")
            shutil.copy(root / "data/market.json", baseline)
            run("publish=false\n")
            run("publish=true\n", force="true")
            source.write_text("invalid")
            run(None, force="true")
            source.unlink()
            run(None)
