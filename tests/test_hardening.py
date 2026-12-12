"""Offline publication, privacy, size and supply-chain regressions."""
import base64
import hashlib
import io
import json
import shutil
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

import market_engine as engine
from market_input import (MAX_INPUT_BYTES, MAX_INTEGER, MAX_MARKET_BYTES,
                          InvalidMarket, read_json, validate_market)
from stage_site import ROOT_FILES, stage
from test_market import NOW, SECRET, feed

ROOT = Path(__file__).resolve().parents[1]


class PublicationSecurity(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.output = self.root / "data/market.json"
        self.site = self.root / "_site"
        self.enterContext(redirect_stdout(io.StringIO()))
        self.enterContext(patch.object(engine, "OUTPUT_FILE", self.output))

    def build(self):
        data = validate_market(feed(), NOW)
        periods = engine.build_period_valuations(data)
        values = engine.build_market_valuations(data, periods)
        engine.export_market_data(data, values, engine.build_price_history(data),
                                  engine.build_market_trends(periods, values), periods)

    def prepare(self):
        for name in ROOT_FILES:
            shutil.copyfile(ROOT / name, self.root / name)
        shutil.copytree(ROOT / "assets", self.root / "assets")
        self.build()

    def test_direct_read_and_candidate_limit_preserve_previous(self):
        source = self.root / "source"
        with source.open("wb") as file:
            file.truncate(MAX_INPUT_BYTES + 1)
        with self.assertRaisesRegex(InvalidMarket, "size"):
            read_json(source)
        self.build()
        original = self.output.read_bytes()
        with patch.object(engine, "MAX_MARKET_BYTES", len(original) - 1):
            with self.assertRaises(InvalidMarket):
                self.build()
        self.assertEqual(self.output.read_bytes(), original)

    def test_reject_unsafe_totals_before_display_rounding(self):
        trades = engine.Trades()
        trades.add(MAX_INTEGER, 1)
        with self.assertRaises(InvalidMarket):
            trades.add(1, 1)
        for key, n in (("volume_7d", MAX_INTEGER + 1), ("turnover", MAX_INTEGER),
                       ("ask", MAX_INTEGER), ("price_change", float("inf")),
                       ("stack_price", float("nan"))):
            with self.subTest(key=key), self.assertRaises(InvalidMarket):
                engine.validate_aggregate_bounds({key: n})
        with self.assertRaises(ValueError):
            engine.currency_breakdown(MAX_INTEGER)

    def test_staging_rebuilt_only_from_expected_regular_files(self):
        self.prepare()
        stage(self.root)
        (self.site / "app.js").write_text("stale")
        stage(self.root)
        self.assertEqual((self.site / "app.js").read_bytes(), (ROOT / "app.js").read_bytes())
        self.assertNotIn(SECRET, (self.site / "data/market.json").read_text())
        for directory in (self.site, self.root / "assets", self.root / "data"):
            path = directory / "unexpected.json"
            path.write_text("{}")
            with self.assertRaises(InvalidMarket):
                stage(self.root)
            path.unlink()
        (self.root / "app.js").unlink()
        (self.root / "app.js").symlink_to(ROOT / "app.js")
        with self.assertRaises(InvalidMarket):
            stage(self.root)

    def test_reviewed_logo_required_without_extra_uploads_or_links(self):
        self.prepare()
        logo = self.root / "assets/ncme-logo.png"
        original = logo.read_bytes()
        self.assertTrue(original.startswith(bytes.fromhex("89504e470d0a1a0a")))
        html = (self.root / "index.html").read_text()
        self.assertIn('href="assets/ncme-logo.png"', html)
        self.assertIn('src="assets/ncme-logo.png"', html)
        stage(self.root)
        staged = self.site / "assets"
        self.assertEqual({file.name for file in staged.iterdir()}, {
            "items.js", "items.svg", "chart-4.4.9.js", "chart-LICENSE.md", "ncme-logo.png"
        })
        self.assertEqual((staged / logo.name).read_bytes(), original)
        extra = logo.with_name("original-upload.jpg")
        extra.write_bytes(original)
        with self.assertRaises(InvalidMarket):
            stage(self.root)
        extra.unlink()
        logo.unlink()
        with self.assertRaises(InvalidMarket):
            stage(self.root)
        logo.symlink_to(ROOT / "assets/ncme-logo.png")
        with self.assertRaises(InvalidMarket):
            stage(self.root)

    def test_staging_never_follows_existing_links(self):
        self.prepare()
        self.site.symlink_to(self.root / "assets", target_is_directory=True)
        with self.assertRaises(InvalidMarket):
            stage(self.root)
        self.assertTrue((self.root / "assets/items.js").exists())

    def test_reject_raw_or_nested_private_data_even_under_expected_filename(self):
        self.prepare()
        original = read_json(self.output)
        for record in [feed(), {**original, "shops": []}, {**original, "items": [
                {**original["items"][0], "name": SECRET}, *original["items"][1:]]},
                {**original, "summary": {**original["summary"], "turnover_7d": [SECRET]}}]:
            self.output.write_text(json.dumps(record))
            with self.assertRaises(InvalidMarket):
                stage(self.root)


class BuildPolicy(unittest.TestCase):
    def test_actions_are_pinned_and_permissions_separated(self):
        workflows = ROOT / ".github/workflows"
        for path in workflows.glob("*.yml"):
            source = path.read_text()
            for line in source.splitlines():
                if "uses:" in line:
                    self.assertRegex(line, r"actions/[a-z-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$")
            self.assertIn("persist-credentials: false", source)
        ci = (workflows / "validate.yml").read_text()
        self.assertIn("name: NCME security and regression tests", ci)
        for forbidden in ("pull_request_target", "secrets.", ": write", "market_engine.py",
                          "wiki.settlers", "deploy-pages", "environment:"):
            self.assertNotIn(forbidden, ci)
        sync, deploy = (workflows / "market-sync.yml").read_text().split("  deploy:\n")
        self.assertNotIn(": write", sync)
        self.assertIn("contents: read", sync)
        self.assertIn("pages: write", deploy)
        self.assertIn("id-token: write", deploy)
        self.assertNotIn("checkout@", deploy)

    def test_shared_contract_and_limits(self):
        browser = (ROOT / "app.js").read_text()
        worker = (ROOT / "discord-worker/worker.mjs").read_text()
        def contract(source):
            return source.split("// Shared v2 contract.")[1].split("// End shared v2 contract.")[0]
        self.assertEqual(contract(browser), contract(worker))
        for source in (browser, worker):
            self.assertIn(f"const MAX_MARKET = {MAX_MARKET_BYTES // 1024**2} * 1024 * 1024;", source)

    def test_local_chart_integrity_and_csp(self):
        html = (ROOT / "index.html").read_text()
        chart = (ROOT / "assets/chart-4.4.9.js").read_bytes()
        digest = base64.b64encode(hashlib.sha384(chart).digest()).decode()
        self.assertIn(f'integrity="sha384-{digest}"', html)
        self.assertIn("Chart.js v4.4.9", chart[:100].decode())
        self.assertTrue((ROOT / "assets/chart-LICENSE.md").is_file())
        self.assertLess(html.index("Content-Security-Policy"), html.index("<script"))
        self.assertNotRegex(html, r"unsafe-inline|unsafe-eval|<script[^>]+https?:")
        for directive in ("default-src 'none'", "script-src 'self'", "connect-src 'self'",
                          "base-uri 'none'", "form-action 'none'"):
            self.assertIn(directive, html)
