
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



def main():

    data = load_market_data()

    inspect_market_data(data)
    test_calculations()

    valuations = build_market_valuations(data)

    print("\nNCME ENGINE SUCCESS")


if __name__ == "__main__":
    main()
