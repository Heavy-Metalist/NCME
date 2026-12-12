"""Public aggregate benchmarks, no source rows or identities."""
import unittest

import market_engine as engine


DAY = 86400
TODAY = 20800
# 12 Dec audit, volume and turnover totals followed by official GN per 64.
AUDIT = {
    "cooked_porkchop": (474, 24.555553, 3.315517705, 1248, 78.111098, 4.005697333),
    "iron_ingot": (6913, 846.555546, 7.837343403, 16010, 2003.888899, 8.010549003),
    "white_wool": (20804, 2766.111106, 8.5094747, 48964, 6737.999969, 8.8071236),
    "hay_block": (6635, 237.111101, 2.2871304, 20303, 801.222188, 2.5256474),
    "bread": (1028, 76.222214, 4.7453518, 2167, 158.888862, 4.6926106),
    "oak_log": (7400, 56.888874, 0.4920119, 11544, 103.666651, 0.5747285),
    "spruce_log": (5568, 109.888891, 1.2630907, 11008, 246.888891, 1.4354005),
    "wheat": (848, 11.777766, 0.888888, 1944, 18.999987, 0.625514),
    "sugar_cane": (3072, 21.44443, 0.446759, 6208, 69.333318, 0.7147765),
    "gunpowder": (1152, 61.000002, 3.388889, 5632, 155.333328, 1.7651515),
    "sand": (1280, 11.999995, 0.5999997, 5376, 75.888881, 0.9034391),
    "dark_oak_log": (3648, 42.000018, 0.7368424, 4352, 53.000018, 0.779412),
    "emerald": (90, 90, 64, 546, 546, 64),
}


def snapshot():
    return dict(items={"missing": "Missing"}, trades=[], generated=(TODAY * DAY + 7200) * 1000,
                since_day=TODAY - 70)


def add(data, key, offset, volume, turnover, direction="b"):
    data["items"][key] = key
    data["trades"].append((TODAY * DAY + offset, key, None, direction, volume, turnover))


class VwapTests(unittest.TestCase):
    def test_audit_prices_and_payments(self):
        data = snapshot()
        for key, (q, g, _, total, paid, _) in AUDIT.items():
            add(data, key, 0, q, g)
            add(data, key, -15 * DAY, total - q, paid - g, "s")
        periods = engine.build_period_valuations(data)
        for key, (_, _, week, _, _, month) in AUDIT.items():
            with self.subTest(key=key):
                for period, expected in (("7", week), ("30", month)):
                    price = periods[period][key]["stack_price"]
                    self.assertAlmostEqual(price, expected, delta=5.1e-8)
                    if key in ("cooked_porkchop", "iron_ingot"):
                        self.assertAlmostEqual(price, expected, places=9)
        for key, coins in (("cooked_porkchop", (30, 37)), ("iron_ingot", (71, 73))):
            for period, expected in zip(("7", "30"), coins):
                quote = periods[period][key]
                self.assertEqual(engine.calculate_trade_value(quote["unit_price"], 64)
                                 ["payment"]["total_coins"], expected)

    def test_calendar_boundaries_and_partial_comparison(self):
        data = snapshot()
        for age in (0, 6, 29):
            add(data, "x", -age * DAY, 64, 8)
            add(data, "x", -age * DAY - 1, 64, 4)
        add(data, "x", -59 * DAY, 64, 2)
        add(data, "x", -59 * DAY - 1, 64, 999)
        periods = engine.build_period_valuations(data)
        for period, count in (("1", 1), ("7", 3), ("30", 5)):
            self.assertEqual(periods[period]["x"]["transactions"], count)
            self.assertIsNone(periods[period]["missing"]["stack_price"])
        self.assertEqual(periods["1"]["x"]["price_change"], 100)
        self.assertAlmostEqual(periods["30"]["x"]["price_change"], (6.4 / 3 - 1) * 100)
        data["since_day"] = TODAY - 58
        self.assertIsNone(engine.build_period_valuations(data)["30"]["x"]["price_change"])

    def test_ninety_days_and_all_history(self):
        data = snapshot()
        data["since_day"] = TODAY - 120
        add(data, "x", -89 * DAY, 64, 2)
        add(data, "x", -89 * DAY - 1, 64, 8)
        periods = engine.build_period_valuations(data)
        self.assertEqual(periods["90"]["x"]["stack_price"], 2)
        self.assertEqual(periods["all"]["x"]["stack_price"], 5)
        self.assertIsNone(periods["all"]["x"]["price_change"])
        self.assertIsNone(periods["30"]["x"]["stack_price"])

    def test_daily_weighting_and_seven_day_rankings(self):
        data = snapshot()
        for _ in range(5):
            add(data, "up", -7 * DAY, 2, 1)
            add(data, "up", 0, 3, 3)
            add(data, "down", -7 * DAY, 1, 4)
            add(data, "down", 0, 1, 2)
        add(data, "up", 1, 1, 5, "s")
        add(data, "up", -20 * DAY, 100, 1)
        periods = engine.build_period_valuations(data)
        values = engine.build_market_valuations(data, periods)
        ranks = engine.build_market_trends(periods, values)
        daily = engine.build_price_history(data)["up"][-1]
        self.assertEqual([daily[k] for k in ("price", "low", "high", "volume", "turnover")],
                         [80, 64, 320, 16, 20])
        self.assertEqual(ranks["most_traded"][0]["stack_price"], 80)
        self.assertEqual(ranks["top_gainers"][0]["price_change_7d"], 150)
        self.assertEqual(ranks["top_losers"][0]["price_change_7d"], -50)
        self.assertEqual(ranks["rising_demand"][0]["volume_change_7d"], 60)
