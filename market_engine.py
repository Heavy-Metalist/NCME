
# =========================================
# NCME - NEW CONSTANCE MARKET EXCHANGE
# Market Calculation Engine
# =========================================

import json
from pathlib import Path
from datetime import datetime, timezone
from statistics import median
from collections import defaultdict
from decimal import Decimal, ROUND_HALF_UP

# =========================================
# 1. CONFIGURATION
# =========================================

SOURCE_FILE = Path("/tmp/market.json")
OUTPUT_FILE = Path("data/market.json")

VALUATION_DAYS = 7
VALUATION_PERIODS = (1, 7, 30)
DEFAULT_STACK_SIZE = 64
CURRENCY = "GN"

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

    total_coins = int(
        nuggets_to_coins(nuggets).quantize(
            Decimal("1"),
            rounding=ROUND_HALF_UP
        )
    )

    if total_coins < 0:
        raise ValueError("Currency cannot be negative")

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

    total_value = Decimal(str(unit_price)) * quantity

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
# 4. LOAD AND VALIDATE MARKET DATA
# =========================================

def load_market_data():

    with SOURCE_FILE.open(encoding="utf-8") as file:
        data = json.load(file)

    required_fields = {
        "version": int,
        "generated": int,
        "items": dict,
        "days": list,
        "trades": list
    }

    for field, expected_type in required_fields.items():

        if field not in data:
            raise ValueError(f"Missing field: {field}")

        if not isinstance(data[field], expected_type):
            raise ValueError(f"Invalid field: {field}")

    return data


# =========================================
# 5. INSPECT MARKET STRUCTURE
# =========================================

def inspect_market_data(data):

    print("=" * 45)
    print("NCME MARKET ENGINE")
    print("=" * 45)

    print(f"Registered items: {len(data['items'])}")
    print(f"Transactions: {len(data['trades'])}")
    print(f"Historical records: {len(data['days'])}")

    print("\n--- TRANSACTION SAMPLE ---")

    for trade in data["trades"][:5]:
        print(trade[:6])

    print("\n--- HISTORICAL SAMPLE ---")

    for record in data["days"][:5]:
        print(record)

    print("\n--- TRANSACTION DIRECTIONS ---")

    directions = defaultdict(int)

    for trade in data["trades"]:
        directions[trade[3]] += 1

    for direction, count in directions.items():
        print(f"{direction}: {count}")

    generated = datetime.fromtimestamp(
        data["generated"] / 1000,
        tz=timezone.utc
    )

    print("\n--- DATA TIMESTAMP ---")
    print(generated.isoformat())


# =========================================
# 6. CURRENCY AND CALCULATION TESTS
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
# 7. APPLICATION ENTRY POINT
# =========================================

def inspect_bulk_transactions(data):

    print("\n--- BULK TRANSACTION SAMPLES ---")

    commodities = [
        "minecraft:sand",
        "minecraft:iron_ingot",
        "minecraft:oak_log",
        "minecraft:diamond",
        "minecraft:wheat"
    ]

    for item in commodities:

        print(f"\nCommodity: {item}")

        matches = [
            trade for trade in data["trades"]
            if trade[1] == item and trade[4] >= 16
        ]

        for trade in matches[-5:]:
            print(trade[:6])

    print("\n--- RECENT HISTORICAL RECORDS ---")

    for item in commodities:

        print(f"\nCommodity: {item}")

        matches = [
            record for record in data["days"]
            if record[1] == item
        ]

        for record in matches[-5:]:
            print(record)



def build_market_valuations(data):

    print("\n--- NCME MARKET VALUATIONS ---")

    generated = data["generated"] / 1000
    cutoff = generated - (VALUATION_DAYS * 86400)

    prices = defaultdict(list)
    volumes = defaultdict(int)
    transactions = defaultdict(int)
    turnover = defaultdict(Decimal)

    for trade in data["trades"]:

        timestamp = trade[0]
        item = trade[1]
        direction = trade[3]
        quantity = trade[4]
        total_price = trade[5]

        if direction != "s":
            continue

        if timestamp < cutoff or timestamp > generated:
            continue

        if quantity <= 0 or total_price <= 0:
            continue

        unit_price = calculate_unit_price(
            total_price,
            quantity
        )

        prices[item].append(unit_price)
        volumes[item] += quantity
        transactions[item] += 1
        turnover[item] += Decimal(str(total_price))

    valuations = []

    for item_id, item_name in data["items"].items():

        item_prices = prices.get(item_id, [])

        if item_prices:
            unit_price = median(item_prices)
            stack_price = calculate_stack_price(unit_price)
        else:
            unit_price = None
            stack_price = None

        valuations.append({
            "id": item_id,
            "name": item_name,
            "unit_price": (
                float(unit_price)
                if unit_price is not None
                else None
            ),
            "stack_price": (
                float(stack_price)
                if stack_price is not None
                else None
            ),
            "reference_quantity": DEFAULT_STACK_SIZE,
            "volume_7d": volumes[item_id],
            "transactions_7d": transactions[item_id],
            "turnover_7d": float(turnover[item_id])
        })

    active_items = [
        item for item in valuations
        if item["stack_price"] is not None
    ]

    print(f"Registered commodities: {len(valuations)}")
    print(f"Commodities traded in 7 days: {len(active_items)}")

    print("\n--- TOP 10 MOST TRADED COMMODITIES ---")

    ranked = sorted(
        active_items,
        key=lambda item: item["transactions_7d"],
        reverse=True
    )

    for item in ranked[:10]:

        print(
            f"{item['name']} | "
            f"{item['stack_price']:.4f} GN / 64 | "
            f"{item['transactions_7d']} transactions | "
            f"{item['volume_7d']} items traded"
        )

    return valuations



def build_period_valuations(data):

    print("\n--- NCME MULTI-PERIOD VALUATIONS ---")

    generated = data["generated"] / 1000

    results = {}

    for days in VALUATION_PERIODS:

        current_cutoff = generated - (days * 86400)
        previous_cutoff = generated - (days * 2 * 86400)

        current_prices = defaultdict(list)
        previous_prices = defaultdict(list)

        for trade in data["trades"]:

            timestamp = trade[0]
            item = trade[1]
            direction = trade[3]
            quantity = trade[4]
            total_price = trade[5]

            if direction != "s":
                continue

            if quantity <= 0 or total_price <= 0:
                continue

            if timestamp > generated:
                continue

            unit_price = calculate_unit_price(
                total_price, quantity
            )

            if timestamp >= current_cutoff:

                current_prices[item].append(unit_price)

            elif timestamp >= previous_cutoff:

                previous_prices[item].append(unit_price)

        period_items = {}

        for item_id in data["items"]:

            current = current_prices[item_id]
            previous = previous_prices[item_id]

            current_price = (
                float(median(current)) if current else None
            )

            previous_price = (
                float(median(previous)) if previous else None
            )

            stack_price = (
                float(calculate_stack_price(current_price))
                if current_price is not None else None
            )

            price_change = None

            if days != 30 and current_price is not None:

                price_change = calculate_price_change(
                    current_price, previous_price
                )

            period_items[item_id] = {
                "unit_price": current_price,
                "stack_price": stack_price,
                "price_change": price_change,
                "transactions": len(current)
            }

        results[str(days)] = period_items

        active = sum(
            1 for item in period_items.values()
            if item["unit_price"] is not None
        )

        print(f"{days}D: {active} active commodities")

    return results



def build_price_history(data):

    print("\n--- NCME HISTORICAL PRICE ENGINE ---")

    daily_prices = defaultdict(
        lambda: defaultdict(list)
    )

    daily_volumes = defaultdict(
        lambda: defaultdict(int)
    )

    daily_transactions = defaultdict(
        lambda: defaultdict(int)
    )

    generated = data["generated"] / 1000

    for trade in data["trades"]:

        timestamp = trade[0]
        item = trade[1]
        direction = trade[3]
        quantity = trade[4]
        total_price = trade[5]

        if direction != "s":
            continue

        if quantity <= 0 or total_price <= 0:
            continue

        if timestamp > generated:
            continue

        date = datetime.fromtimestamp(
            timestamp,
            tz=timezone.utc
        ).strftime("%Y-%m-%d")

        unit_price = calculate_unit_price(
            total_price,
            quantity
        )

        daily_prices[item][date].append(unit_price)

        daily_volumes[item][date] += quantity

        daily_transactions[item][date] += 1

    history = {}

    for item_id in data["items"]:

        records = []

        for date in sorted(daily_prices[item_id]):

            prices = daily_prices[item_id][date]

            median_price = median(prices)

            records.append({
                "date": date,
                "price": float(
                    calculate_stack_price(median_price)
                ),
                "low": float(
                    calculate_stack_price(min(prices))
                ),
                "high": float(
                    calculate_stack_price(max(prices))
                ),
                "volume": daily_volumes[item_id][date],
                "transactions":
                    daily_transactions[item_id][date]
            })

        history[item_id] = records

    total_points = sum(
        len(records)
        for records in history.values()
    )

    print(f"Historical price points: {total_points}")

    print("\n--- IRON INGOT PRICE HISTORY ---")

    for record in history.get(
        "minecraft:iron_ingot", []
    )[-7:]:

        print(
            f"{record['date']} | "
            f"{record['price']:.4f} GN / 64 | "
            f"Low: {record['low']:.4f} | "
            f"High: {record['high']:.4f} | "
            f"Volume: {record['volume']}"
        )

    return history




def build_market_trends(data, valuations):

    print("\n--- NCME MARKET TRENDS ---")

    generated = data["generated"] / 1000

    current_cutoff = generated - (7 * 86400)
    previous_cutoff = generated - (14 * 86400)

    previous_prices = defaultdict(list)
    previous_volumes = defaultdict(int)
    previous_transactions = defaultdict(int)

    for trade in data["trades"]:

        timestamp = trade[0]
        item = trade[1]
        direction = trade[3]
        quantity = trade[4]
        total_price = trade[5]

        if direction != "s":
            continue

        if quantity <= 0 or total_price <= 0:
            continue

        if not previous_cutoff <= timestamp < current_cutoff:
            continue

        unit_price = calculate_unit_price(
            total_price,
            quantity
        )

        previous_prices[item].append(unit_price)
        previous_volumes[item] += quantity
        previous_transactions[item] += 1

    for item in valuations:

        item_id = item["id"]

        old_prices = previous_prices[item_id]

        previous_price = (
            float(median(old_prices))
            if old_prices
            else None
        )

        current_price = item["unit_price"]

        item["price_change_7d"] = (
            calculate_price_change(
                current_price,
                previous_price
            )
            if current_price is not None
            else None
        )

        item["volume_change_7d"] = (
            calculate_price_change(
                item["volume_7d"],
                previous_volumes[item_id]
            )
        )

        item["transaction_change_7d"] = (
            calculate_price_change(
                item["transactions_7d"],
                previous_transactions[item_id]
            )
        )

    active_items = [
        item for item in valuations
        if item["unit_price"] is not None
    ]

    # Require at least 5 transactions in both
    # periods for percentage-based rankings.

    comparable_items = [
        item for item in active_items
        if item["transactions_7d"] >= 5
        and previous_transactions[item["id"]] >= 5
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

    print("\n--- TOP GAINERS ---")

    for item in top_gainers:
        print(
            f"{item['name']} | "
            f"{item['price_change_7d']:+.2f}%"
        )

    print("\n--- TOP LOSERS ---")

    for item in top_losers:
        print(
            f"{item['name']} | "
            f"{item['price_change_7d']:+.2f}%"
        )

    print("\n--- RISING TRADING VOLUME ---")

    for item in rising_demand:
        print(
            f"{item['name']} | "
            f"{item['volume_change_7d']:+.2f}%"
        )

    return {
        "most_traded": most_traded,
        "top_gainers": top_gainers,
        "top_losers": top_losers,
        "rising_demand": rising_demand
    }




def export_market_data(data, valuations, history, trends, period_valuations):

    print("\n--- NCME DATA EXPORT ---")

    active_items = [
        item for item in valuations
        if item["unit_price"] is not None
    ]

    market = {
        "version": 1,

        "source": "Settlers Market",

        "generated": data["generated"],

        "currency": CURRENCY,

        "reference_quantity": DEFAULT_STACK_SIZE,

        "valuation_days": VALUATION_DAYS,

        "methodology": {
            "valuation": "7-day median unit price",
            "transaction_side": "sell",
            "history": "Daily median unit price",
            "timezone": "UTC",
            "trend_comparison": "7 days vs previous 7 days",
            "minimum_trend_transactions": 5
        },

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
        "trends": trends
    }

    OUTPUT_FILE.parent.mkdir(
        parents=True,
        exist_ok=True
    )

    with OUTPUT_FILE.open(
        "w",
        encoding="utf-8"
    ) as file:

        json.dump(
            market,
            file,
            ensure_ascii=False,
            indent=2,
            allow_nan=False
        )

    # Verify that the exported file is valid JSON

    with OUTPUT_FILE.open(
        encoding="utf-8"
    ) as file:

        exported = json.load(file)

        assert len(exported["items"]) == len(valuations)

    for days in VALUATION_PERIODS:

        period = exported["period_valuations"][str(days)]

        assert len(period) == len(valuations), (
            f"Missing commodities in {days}D valuations"
        )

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

    data = load_market_data()

    inspect_market_data(data)

    test_calculations()

    valuations = build_market_valuations(data)

    period_valuations = build_period_valuations(data)

    history = build_price_history(data)

    trends = build_market_trends(data, valuations)

    export_market_data(
        data,
        valuations,
        history,
        trends,
        period_valuations
    )

    print("\nNCME ENGINE SUCCESS")


if __name__ == "__main__":
    main()


