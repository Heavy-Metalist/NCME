import io
import json
import os
import tempfile
import time
import unittest
from contextlib import redirect_stdout
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

import market_engine as engine
from market_input import InvalidMarket, MAX_AGE_MS, read_json, validate_market


IRON = "minecraft:iron_ingot"
SECRET = "PrivateIdentity"
NOW = 1797076800000


def feed(now=NOW):
    end = now // 1000
    day = datetime.fromtimestamp(end, timezone.utc).date().isoformat()
    items = {IRON: SECRET, "minecraft:paper#" + SECRET: SECRET}
    items.update({f"mod:item{i}": "Unknown" for i in range(10)})
    return {
        "version": 1, "generated": now, "every": 60, "since": "2020-01-01",
        "items": items, "shops": [{"name": SECRET, "item": IRON, "side": "sell", "region": 1,
                                     "state": "open", "offers": [[64, 10]]}],
        "trades": [
            [end, IRON, 1, "s", 64, 8, SECRET],
            [end, IRON, 1, "s", 128, 20, SECRET],
            [end, IRON, 1, "s", 32, 3, SECRET],
            [end - 8 * 86400, IRON, 1, "s", 64, 4, SECRET],
        ] + [[end, IRON, 1, "b", 64, 990, SECRET] for _ in range(20)],
        "days": [[day, IRON, 1, "s", 3, 224, 1, 2, 3] for _ in range(10)],
    }


class MarketTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.source = Path(tmp.name) / "source.json"
        self.output = Path(tmp.name) / "market.json"
        self.logs = io.StringIO()
        for context in (
            patch.object(engine, "OUTPUT_FILE", self.output),
            patch.dict(os.environ, {"NCME_SOURCE": str(self.source), "NCME_PREVIOUS": ""}),
            redirect_stdout(self.logs),
        ):
            context.__enter__()
            self.addCleanup(context.__exit__, None, None, None)

    def test_strict_json(self):
        for raw in [b'', b'{"a":', b'{"a":1,"a":2}', b'NaN', b'-Infinity',
                    b'1e400', b'\xff', b'{"PrivateIdentity":}']:
            self.source.write_bytes(raw)
            with self.assertRaises(InvalidMarket) as error:
                read_json(self.source)
            self.assertNotIn(SECRET, str(error.exception))

    def test_schema_and_freshness(self):
        for key, value in [
            ("version", True), ("version", 2), ("generated", NOW // 1000),
            ("generated", NOW + 301000), ("generated", NOW - MAX_AGE_MS - 1),
            ("since", "2026-02-29"), ("every", False), ("items", []),
            ("shops", {}), ("days", []), ("trades", feed()["trades"][:1]),
        ]:
            with self.subTest(field=key), self.assertRaises(InvalidMarket):
                validate_market({**feed(), key: value}, NOW)
        for key in feed():
            data = feed()
            del data[key]
            with self.subTest(missing=key), self.assertRaises(InvalidMarket):
                validate_market(data, NOW)

    def test_reject_bad_rows(self):
        for collection, index, value in [
            ("trades", 0, NOW), ("trades", 0, 0), ("trades", 0, NOW // 1000 + 1),
            ("trades", 1, "unknown"), ("trades", 2, True), ("trades", 3, SECRET),
            ("trades", 4, False), ("trades", 4, 1.5), ("trades", 4, 0),
            ("trades", 5, "1"), ("trades", 5, float("nan")), ("trades", 5, -1),
            ("trades", 5, float("inf")), ("trades", 6, {}),
            ("days", 0, "2026-02-31"), ("days", 0, "2099-01-01"),
            ("days", 4, 0), ("days", 5, -1), ("days", 6, 3), ("days", 7, None),
        ]:
            data = feed()
            data[collection][0][index] = value
            with self.subTest(collection=collection, field=index), self.assertRaises(InvalidMarket):
                validate_market(data, NOW)
        for collection in ("trades", "days"):
            data = feed()
            data[collection][0].pop()
            with self.assertRaises(InvalidMarket):
                validate_market(data, NOW)

    def test_no_recent_sales(self):
        data = feed()
        for row in data["trades"]:
            row[0] = NOW // 1000 - 8 * 86400
        with self.assertRaises(InvalidMarket):
            validate_market(data, NOW)

    def test_deployment_baseline(self):
        counts = {"registered_items": 12, "total_transactions": 24, "transactions_7d": 3}
        previous = {"generated": NOW, "summary": counts}
        validate_market(feed(), NOW, previous)
        for bad in [{}, dict(previous, generated=NOW + 1)] + [
            dict(previous, summary={**counts, field: 1000}) for field in counts
        ]:
            with self.assertRaises(InvalidMarket):
                validate_market(feed(), NOW, bad)

    def test_baseline_failure_prevents_replacement(self):
        self.output.write_text("last good")
        self.source.write_text(json.dumps(feed(time.time_ns() // 1_000_000)))
        baseline = self.source.with_suffix(".baseline")
        with patch.dict(os.environ, {"NCME_PREVIOUS": str(baseline)}):
            for invalid in [None, "null", "{}", "truncated"]:
                if invalid is not None:
                    baseline.write_text(invalid)
                with self.assertRaises(InvalidMarket):
                    engine.main()
                self.assertEqual(self.output.read_text(), "last good")

    def test_failed_run_keeps_last_export(self):
        self.output.write_text("last good")
        self.source.write_text(SECRET)
        with self.assertRaises(InvalidMarket):
            engine.main()
        self.source.write_text(json.dumps(feed(time.time_ns() // 1_000_000)))
        with patch.object(engine, "build_price_history", return_value={}):
            with self.assertRaises(InvalidMarket):
                engine.main()
        self.assertEqual(self.output.read_text(), "last good")
        self.assertNotIn(SECRET, self.logs.getvalue())

    def test_private_fields_and_valuation_regression(self):
        self.source.write_text(json.dumps(feed(time.time_ns() // 1_000_000)))
        engine.main()
        text = self.output.read_text()
        self.assertNotIn(SECRET, text + self.logs.getvalue())
        result = json.loads(text)
        self.assertEqual(set(result), {"version", "source", "generated", "currency",
                         "reference_quantity", "valuation_days", "methodology",
                         "summary", "items", "history", "period_valuations", "listing_averages", "trends"})
        self.assertEqual(len(result["items"]), 12)
        iron = next(item for item in result["items"] if item["id"] == IRON)
        self.assertEqual(iron["name"], "Iron Ingot")
        self.assertEqual((result["version"], result["valuation_days"]), (2, 30))
        self.assertEqual(iron["stack_price"], 19835 / 1568 * 64)
        self.assertEqual(iron["unit_price"], 19835 / 1568)
        self.assertEqual(iron["turnover_7d"], 19831)
        self.assertEqual(iron["transactions_7d"], 23)
        self.assertEqual(iron["volume_7d"], 1504)
        week = 19831 / 1504 * 64
        self.assertAlmostEqual(iron["price_change_7d"], (week / 4 - 1) * 100)
        self.assertEqual(result["trends"]["most_traded"][0]["stack_price"], week)
        point = result["history"][IRON][-1]
        self.assertEqual(point, dict(date=point["date"], price=week, low=6, high=990,
                                     volume=1504, transactions=23, turnover=19831))
        periods = result["period_valuations"]
        self.assertEqual([periods[d][IRON]["stack_price"] for d in ("1", "7", "30")],
                         [week, week, iron["stack_price"]])
        self.assertIsNone(periods["30"][IRON]["price_change"])

    def test_buy_only_market(self):
        data = feed()
        for row in data["trades"]:
            row[3] = "b"
        clean = validate_market(data, NOW)
        self.assertEqual(engine.build_period_valuations(clean)["7"][IRON]["transactions"], 23)

    def test_one_best_unit_price_per_open_shop(self):
        data = feed()
        base = data["shops"][0]
        data["shops"] = [
            dict(base, offers=[[4, 8], [16, 8]], stock=1),
            dict(base, offers=[[1, 3]], stock=5000, region=2),
            dict(base, side="buy", offers=[[1, 2], [4, 12]]),
            dict(base, side="buy", offers=[[2, 8]]),
            dict(base, state="sold-out", offers=[[1, 100]]),
            dict(base, state="unpriced", offers=[]),
            dict(base, side="buy", state="out-of-gold", offers=[[1, 100]]),
            dict(base, side="buy", state="full", offers=[[1, 100]])
        ]
        clean = validate_market(data, NOW)
        self.assertEqual(clean["listing_averages"], {IRON: {"ask": 1.75, "bid": 3.5}})
        self.assertNotIn(SECRET, str(clean))

    def test_invalid_listing_rejects_snapshot(self):
        for offers in (None, [], [[1]], [[0, 2]], [[True, 1]], [[1, -1]], [[1, float("inf")]],
                       [[64, 1], [1, SECRET]], [[1, 1, SECRET]]):
            data = feed()
            data["shops"][0]["offers"] = offers
            with self.assertRaises(InvalidMarket):
                validate_market(data, NOW)
        self.assertNotIn(SECRET, self.logs.getvalue())

    def test_listing_only_change_keeps_trade_statistics_and_history(self):
        data = feed(time.time_ns() // 1_000_000)
        def export():
            self.source.write_text(json.dumps(data))
            engine.main()
            return json.loads(self.output.read_text())
        before = export()
        data["shops"].append(dict(data["shops"][0], item="mod:item0", offers=[[2, 3]]))
        after = export()
        self.assertNotIn(SECRET, str(after))
        self.assertEqual(len(after["listing_averages"]), 2)
        self.assertNotEqual(before.pop("listing_averages"), after.pop("listing_averages"))
        self.assertEqual(before, after)

    def test_currency_calculations(self):
        engine.test_calculations()
