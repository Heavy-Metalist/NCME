
# =========================================
# NCME - NEW CONSTANCE MARKET EXCHANGE
# Market Calculation Engine
# =========================================

import json
import os
from tempfile import TemporaryDirectory

from market_input import (MAX_INTEGER, MAX_MARKET_BYTES, InvalidMarket,
                          load_market_data, read_json, require)
from pathlib import Path
from datetime import datetime, timezone
from math import ceil
from collections import defaultdict
from decimal import Decimal

# =========================================
# 1. CONFIGURATION
# =========================================

SOURCE_FILE = Path("/tmp/market.json")
OUTPUT_FILE = Path("data/market.json")

VALUATION_DAYS = 30
VALUATION_PERIODS = (1, 7, 30, 90)
DEFAULT_STACK_SIZE = 64
CURRENCY = "GN"
METHODOLOGY = {
    "valuation": "30 UTC calendar days, completed-trade VWAP",
    "transaction_side": "both",
    "history": "Daily VWAP",
    "checker": "Sales first, otherwise mean best open ask (buy) or bid (sell), GN per item",
    "timezone": "UTC",
    "trend_comparison": "7 days vs previous 7 days",
    "minimum_trend_transactions": 5
}

# =========================================
# 2. SETTLERS CURRENCY SYSTEM
# =========================================

COINS_PER_NUGGET = 9
COINS_PER_INGOT = 81
COINS_PER_BLOCK = 729

NUGGETS_PER_INGOT = 9
NUGGETS_PER_BLOCK = 81


def nuggets_to_coins(nuggets):
    return Decimal(str(nuggets)) * COINS_PER_NUGGET


def coins_to_nuggets(coins):
    return Decimal(str(coins)) / COINS_PER_NUGGET


def currency_breakdown(nuggets):

    if nuggets < 0:
        raise ValueError("Currency cannot be negative")
    total_coins = max(1, ceil(float(nuggets) * 9)) if nuggets else 0

    if total_coins > MAX_INTEGER:
        raise ValueError("Unsafe payment amount")

    blocks, remainder = divmod(
        total_coins, COINS_PER_BLOCK
    )

    ingots, remainder = divmod(
        remainder, COINS_PER_INGOT
    )

    nuggets, coins = divmod(
        remainder, COINS_PER_NUGGET
    )

    return {
        "blocks": blocks,
        "ingots": ingots,
        "nuggets": nuggets,
        "coins": coins,
        "total_coins": total_coins
    }


# =========================================
# 3. PRICE CALCULATIONS
# =========================================

def calculate_unit_price(total_price, quantity):

    if quantity <= 0:
        raise ValueError("Quantity must be positive")

    return Decimal(str(total_price)) / quantity


def calculate_stack_price(
    unit_price,
    stack_size=DEFAULT_STACK_SIZE
):

    return Decimal(str(unit_price)) * stack_size


def calculate_trade_value(unit_price, quantity):

    if quantity < 0:
        raise ValueError("Quantity cannot be negative")

    total_value = float(unit_price) * quantity

    return {
        "quantity": quantity,
        "value_nuggets": float(total_value),
        "payment": currency_breakdown(total_value)
    }


def calculate_price_change(current, previous):

    if previous is None or previous <= 0:
        return None

    return ((current - previous) / previous) * 100


# =========================================
# 4. CURRENCY AND CALCULATION TESTS
# =========================================

def test_calculations():

    print("\n--- CURRENCY SYSTEM TEST ---")

    print("1 Gold Block = 729 coins")
    print("1 Gold Ingot = 81 coins")
    print("1 Gold Nugget = 9 coins")

    assert nuggets_to_coins(81) == 729
    assert nuggets_to_coins(9) == 81
    assert nuggets_to_coins(1) == 9

    # Simulated transaction:
    # 8 items sold for 1 gold nugget

    unit_price = calculate_unit_price(1, 8)
    stack_price = calculate_stack_price(unit_price)

    assert stack_price == 8

    print("\n--- STACK VALUATION TEST ---")
    print(f"Unit price: {unit_price} GN")
    print(f"Stack price: {stack_price} GN")

    # Simulated valuation of 1000 items

    result = calculate_trade_value(unit_price, 1000)

    assert result["value_nuggets"] == 125
    assert result["payment"]["total_coins"] == 1125

    print("\n--- TRADE CALCULATOR TEST ---")
    print(f"Quantity: {result['quantity']}")
    print(f"Value: {result['value_nuggets']} GN")

    payment = result["payment"]

    print(f"Gold Blocks: {payment['blocks']}")
    print(f"Gold Ingots: {payment['ingots']}")
    print(f"Gold Nuggets: {payment['nuggets']}")
    print(f"Gold Coins: {payment['coins']}")

    print("\nAll calculation tests passed.")


# =========================================
# 5. MARKET VALUATIONS
# =========================================

class Trades:
    """One completed-trade bucket, accumulated in upstream observation order."""

    def __init__(self):
        self.volume = self.count = 0
        self.turnover = self.weighted_sum = 0.0
        self.low = self.high = None

    def add(self, quantity, paid):
        require(self.volume + quantity <= MAX_INTEGER, "Unsafe aggregate volume")
        price = paid / quantity
        require(price * DEFAULT_STACK_SIZE * COINS_PER_NUGGET <= MAX_INTEGER,
                "Unsafe stack valuation")
        # Mirror market.js stats() operations, including IEEE-754 coin boundaries.
        self.weighted_sum += price * quantity
        self.turnover += paid
        self.volume += quantity
        self.count += 1
        self.low = price if self.low is None else min(self.low, price)
        self.high = price if self.high is None else max(self.high, price)

    @property
    def unit_price(self):
        return self.weighted_sum / self.volume if self.volume else None

    def quote(self, previous):
        unit = self.unit_price
        return {
            "unit_price": unit,
            "stack_price": unit * DEFAULT_STACK_SIZE if unit is not None else None,
            "transactions": self.count,
            "volume": self.volume,
            "turnover": self.turnover,
            "price_change": calculate_price_change(unit, previous.unit_price)
            if unit is not None and previous else None
        }


def build_period_valuations(data):
    today = data["generated"] // 86_400_000
    buckets = defaultdict(Trades)
    for timestamp, item, _, _, quantity, paid in data["trades"]:
        buckets[item, "all"].add(quantity, paid)
        age = today - timestamp // 86400
        for days in VALUATION_PERIODS:
            if 0 <= age < 2 * days:
                buckets[item, days, age >= days].add(quantity, paid)

    periods = {"all": {item: buckets[item, "all"].quote(None) for item in data["items"]}}
    for days in VALUATION_PERIODS:
        values = {}
        complete = data["since_day"] <= today - 2 * days + 1
        for item in data["items"]:
            current = buckets[item, days, False]
            prior = buckets[item, days, True] if complete else None
            quote = current.quote(prior)
            if days == 7:
                for key, attr in (("volume", "volume"), ("transaction", "count")):
                    quote[key + "_change"] = calculate_price_change(
                        getattr(current, attr), getattr(prior, attr)
                    ) if prior else None
                quote["previous_transactions"] = prior.count if prior else 0
            values[item] = quote
        periods[str(days)] = values
    return periods


def build_market_valuations(data, periods):
    valuations = []
    for item, name in data["items"].items():
        primary = periods[str(VALUATION_DAYS)][item]
        week = periods["7"][item]
        valuations.append({
            "id": item, "name": name, "reference_quantity": DEFAULT_STACK_SIZE,
            "unit_price": primary["unit_price"], "stack_price": primary["stack_price"],
            **{key + "_7d": week[key] for key in (
                "transactions", "volume", "turnover", "price_change",
                "volume_change", "transaction_change")}
        })
    return valuations


def build_price_history(data):
    daily = defaultdict(lambda: defaultdict(Trades))
    for timestamp, item, _, _, quantity, paid in data["trades"]:
        day = datetime.fromtimestamp(timestamp, timezone.utc).date().isoformat()
        daily[item][day].add(quantity, paid)
    return {
        item: [{
            "date": day,
            "price": bucket.unit_price * DEFAULT_STACK_SIZE,
            "low": bucket.low * DEFAULT_STACK_SIZE,
            "high": bucket.high * DEFAULT_STACK_SIZE,
            "volume": bucket.volume,
            "transactions": bucket.count,
            "turnover": bucket.turnover
        } for day, bucket in sorted(daily[item].items())]
        for item in data["items"]
    }


def build_market_trends(periods, valuations):
    week = periods["7"]
    active_items = [
        dict(item, unit_price=week[item["id"]]["unit_price"],
             stack_price=week[item["id"]]["stack_price"])
        for item in valuations if item["transactions_7d"]
    ]

    # Require at least 5 transactions in both
    # periods for percentage-based rankings.

    comparable_items = [
        item for item in active_items
        if item["transactions_7d"] >= 5
        and week[item["id"]]["previous_transactions"] >= 5
        and item["price_change_7d"] is not None
    ]

    most_traded = sorted(
        active_items,
        key=lambda item: item["transactions_7d"],
        reverse=True
    )[:10]

    top_gainers = sorted(
        [
            item for item in comparable_items
            if item["price_change_7d"] > 0
        ],
        key=lambda item: item["price_change_7d"],
        reverse=True
    )[:10]

    top_losers = sorted(
        [
            item for item in comparable_items
            if item["price_change_7d"] < 0
        ],
        key=lambda item: item["price_change_7d"]
    )[:10]

    rising_demand = sorted(
        [
            item for item in comparable_items
            if item["volume_change_7d"] is not None
            and item["volume_change_7d"] > 0
        ],
        key=lambda item: item["volume_change_7d"],
        reverse=True
    )[:10]

    return {
        "most_traded": most_traded,
        "top_gainers": top_gainers,
        "top_losers": top_losers,
        "rising_demand": rising_demand
    }




def validate_aggregate_bounds(value, key=""):
    """Reject unrepresentable totals before replacing the previous snapshot."""
    if isinstance(value, dict):
        for field, child in value.items():
            validate_aggregate_bounds(child, field)
    elif isinstance(value, list):
        for child in value:
            validate_aggregate_bounds(child)
    elif type(value) in (float, int):
        # Direct comparisons also reject non-finite floats. No price rounding.
        require(-MAX_INTEGER <= value <= MAX_INTEGER, "Unsafe aggregate number")
        if key in ("turnover", "turnover_7d", "price", "low", "high", "stack_price"):
            require(0 <= value * COINS_PER_NUGGET <= MAX_INTEGER, "Unsafe coin total")
        if key in ("ask", "bid", "unit_price"):
            require(0 < value * DEFAULT_STACK_SIZE * COINS_PER_NUGGET <= MAX_INTEGER,
                    "Unsafe unit price")


def export_market_data(data, valuations, history, trends, period_valuations):

    print("\n--- NCME DATA EXPORT ---")

    active_items = [
        item for item in valuations
        if item["transactions_7d"]
    ]

    market = {
        "version": 2,

        "source": "Settlers Market",

        "generated": data["generated"],

        "currency": CURRENCY,

        "reference_quantity": DEFAULT_STACK_SIZE,

        "valuation_days": VALUATION_DAYS,

        "methodology": METHODOLOGY,

        "summary": {
            "registered_items": len(valuations),

            "active_items_7d": len(active_items),

            "total_transactions": len(data["trades"]),

            "transactions_7d": sum(
                item["transactions_7d"]
                for item in valuations
            ),

            "volume_7d": sum(
                item["volume_7d"]
                for item in valuations
            ),

            "turnover_7d": sum(
                item["turnover_7d"]
                for item in valuations
            ),

            "historical_points": sum(
                len(records)
                for records in history.values()
            )
        },

        "items": sorted(
            valuations,
            key=lambda item: item["name"].lower()
        ),

        "history": history,
        "period_valuations": period_valuations,
        "listing_averages": data["listing_averages"],
        "trends": trends
    }

    validate_aggregate_bounds(market)
    require(not OUTPUT_FILE.parent.is_symlink() and not OUTPUT_FILE.is_symlink(),
            "Invalid output path")
    OUTPUT_FILE.parent.mkdir(
        parents=True,
        exist_ok=True
    )

    # Stage on the same filesystem so replacement is atomic.
    with TemporaryDirectory(dir=OUTPUT_FILE.parent) as tmp:
        candidate = Path(tmp) / "market.json"
        with candidate.open("w", encoding="utf-8") as file:
            json.dump(market, file, ensure_ascii=False, indent=2, allow_nan=False)
        exported = read_json(candidate, MAX_MARKET_BYTES)
        ids = set(data["items"])
        require(len(exported["items"]) == len(ids)
                and {item["id"] for item in exported["items"]} == ids
                and set(exported["history"]) == ids
                and exported["summary"]["historical_points"] > 0,
                "Incomplete market export")
        for days in (*VALUATION_PERIODS, "all"):
            require(set(exported["period_valuations"][str(days)]) == ids,
                    "Incomplete period export")
        candidate.replace(OUTPUT_FILE)

    print("Multi-period valuation validation: PASSED")

    print(f"Output file: {OUTPUT_FILE}")
    print(
        f"File size: "
        f"{OUTPUT_FILE.stat().st_size / 1024:.2f} KB"
    )

    print(
        f"Exported commodities: "
        f"{len(exported['items'])}"
    )

    print("JSON export validation successful.")

    print("NCME DATA EXPORT SUCCESS")



def main():

    previous = os.environ.get("NCME_PREVIOUS")
    data = load_market_data(Path(os.environ.get("NCME_SOURCE", SOURCE_FILE)),
                            Path(previous) if previous else None)

    period_valuations = build_period_valuations(data)

    valuations = build_market_valuations(data, period_valuations)
    history = build_price_history(data)

    trends = build_market_trends(period_valuations, valuations)

    export_market_data(
        data,
        valuations,
        history,
        trends,
        period_valuations
    )

    print("\nNCME ENGINE SUCCESS")


if __name__ == "__main__":
    try:
        main()
    except InvalidMarket as error:
        raise SystemExit(f"Market validation failed: {error}") from None


