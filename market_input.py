"""Validate the Settlers v1 feed before passing a reduced projection to NCME."""

import hashlib
import json
import math
import re
import time
from datetime import date, datetime, timezone
from pathlib import Path


MAX_AGE_MS = 6 * 60 * 60 * 1000
CLOCK_SKEW_MS = 5 * 60 * 1000
MAX_INPUT_BYTES = 32 * 1024 * 1024
MAX_MARKET_BYTES = 4 * 1024 * 1024
MAX_INTEGER = 2**53 - 1
PUBLIC_ITEMS = json.loads(Path(__file__).with_name("public_items.json").read_text())


# Keep known base icons for anonymous variants without disclosing free text.
PUBLIC_BASES = {key.split("#")[0] for key in PUBLIC_ITEMS} | {"minecraft:oak_leaves"}


class InvalidMarket(ValueError):
    """Only fixed diagnostic messages may be logged."""


def require(condition, message):
    if not condition:
        raise InvalidMarket(message)


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, "Duplicate JSON key")
        result[key] = value
    return result


def finite_number(token):
    number = float(token)
    require(math.isfinite(number), "Non-finite JSON number")
    return number


def read_json(path, limit=MAX_INPUT_BYTES):
    try:
        require(path.is_file() and not path.is_symlink() and path.stat().st_size <= limit,
                "Invalid market file or size")
        with path.open("rb") as source:
            raw = source.read(limit + 1)
        require(len(raw) <= limit, "Oversized market file")
        return json.loads(raw.decode("utf-8"), object_pairs_hook=unique_object,
                          parse_constant=finite_number, parse_float=finite_number)
    except InvalidMarket:
        raise
    except (ValueError, RecursionError, OSError):
        raise InvalidMarket("Unreadable or invalid JSON response") from None


def integer(value, minimum=1):
    return type(value) is int and minimum <= value <= MAX_INTEGER


def price(value):
    return type(value) in (int, float) and 1e-12 <= value <= MAX_INTEGER


def utc_date(value):
    try:
        parsed = date.fromisoformat(value)
        require(parsed.isoformat() == value, "Invalid date format")
        return parsed
    except (TypeError, ValueError):
        raise InvalidMarket("Invalid UTC date") from None


def public_item(key):
    # Never echo an unreviewed name, namespace or custom suffix into Pages.
    if key in PUBLIC_ITEMS:
        return key, PUBLIC_ITEMS[key]
    digest = hashlib.sha256(key.encode("utf-8")).hexdigest()[:20]
    base = key.split("#")[0]
    prefix = base + "#" if base in PUBLIC_BASES else "ncme:"
    return prefix + digest, "Custom item " + digest[:10]


def validate_market(data, now_ms, previous=None):
    require(type(data) is dict and type(data.get("version")) is int
            and data["version"] == 1, "Unsupported market schema")
    generated = data.get("generated")
    require(integer(generated) and now_ms - MAX_AGE_MS <= generated <= now_ms + CLOCK_SKEW_MS,
            "Stale or invalid generation time")
    end = generated // 1000
    start = utc_date(data.get("since"))
    today = datetime.fromtimestamp(end, timezone.utc).date()
    require(date(2009, 1, 1) <= start <= today and integer(data.get("every")),
            "Invalid source interval")
    start_seconds = int(datetime.combine(start, datetime.min.time(), timezone.utc).timestamp())

    items = data.get("items")
    trades = data.get("trades")
    days = data.get("days")
    shops = data.get("shops")
    require(type(items) is dict and len(items) >= 10 and
            type(trades) is list and len(trades) >= 20 and
            type(days) is list and len(days) >= 10 and
            type(shops) is list and shops and all(type(s) is dict for s in shops),
            "Missing or suspiciously small market collections")

    ids = {}
    names = {}
    for key, label in items.items():
        require(len(key) <= 512 and key.isprintable()
                and re.fullmatch(r"[a-z0-9_.-]+:[a-z0-9_./-]+(?:#.+)?", key)
                and isinstance(label, str) and label.strip() and label.isprintable(),
                "Invalid commodity metadata")
        public_id, name = public_item(key)
        require(public_id not in names, "Commodity ID collision")
        ids[key] = public_id
        names[public_id] = name

    # Each open shop contributes exactly one best unit price, regardless
    # of bundle count, stock or region. Discard all identifying data here.
    totals = {}
    for shop in shops:
        require(type(shop.get("item")) is str and shop["item"] in ids
                and shop.get("side") in ("buy", "sell") and integer(shop.get("region")),
                "Invalid shop reference")
        offers = shop.get("offers")
        require(isinstance(shop.get("state"), str) and shop["state"].strip()
                and isinstance(offers, list), "Invalid shop state or offers")
        if shop["state"] != "open":
            continue
        require(offers and all(isinstance(pair, list) and len(pair) == 2
                               and integer(pair[0]) and price(pair[1]) for pair in offers),
                "Invalid open offer")
        asking = shop["side"] == "sell"
        best = (min if asking else max)(paid / quantity for quantity, paid in offers)
        key = (ids[shop["item"]], "ask" if asking else "bid")
        total, count = totals.get(key, (0.0, 0))
        require(best * 64 * 9 <= MAX_INTEGER, "Unsafe listing amount")
        totals[key] = (total + best, count + 1)

    listings = {}
    for (item, side), (total, count) in totals.items():
        listings.setdefault(item, {})[side] = total / count

    def valid_reference(row):
        return (type(row[1]) is str and row[1] in ids and integer(row[2])
                and row[3] in ("s", "b"))

    safe_trades = []
    recent_sales = 0
    for row in trades:
        require(type(row) is list and len(row) == 7 and valid_reference(row)
                and integer(row[0]) and start_seconds <= row[0] <= end
                and integer(row[4]) and price(row[5]) and type(row[6]) is str,
                "Invalid trade record")
        # Retain positional indices used by the valuation functions.
        safe_trades.append((row[0], ids[row[1]], None, row[3], row[4], row[5]))
        if row[0] // 86400 >= end // 86400 - 6:
            recent_sales += 1
    require(recent_sales > 0, "No recent trade activity")

    for row in days:
        require(type(row) is list and len(row) == 9 and valid_reference(row)
                and start <= utc_date(row[0]) <= today
                and integer(row[4]) and integer(row[5], minimum=0)
                and all(price(number) for number in row[6:])
                and row[6] <= row[7] <= row[8], "Invalid historical record")

    if previous is not None:
        check_previous(previous, generated, len(items), len(trades), recent_sales)

    print(f"Items: {len(items)}, trades: {len(trades)}, "
          f"historical rows: {len(days)}, seven-day sales: {recent_sales}")
    return {"generated": generated, "since_day": start_seconds // 86400, "items": names,
            "trades": safe_trades, "listing_averages": listings}


def check_previous(previous, generated, items, trades, sales):
    require(type(previous) is dict and integer(previous.get("generated"))
            and type(previous.get("summary")) is dict, "Invalid deployment baseline")
    require(generated >= previous["generated"], "Source predates deployed market")
    for field, current in (("registered_items", items), ("total_transactions", trades),
                           ("transactions_7d", sales)):
        old = previous["summary"].get(field)
        require(integer(old) and current * 5 >= old, "Suspicious market count drop")


def load_market_data(path, previous_path=None):
    previous = read_json(previous_path, MAX_MARKET_BYTES) if previous_path else None
    if previous_path and previous is None:
        raise InvalidMarket("Missing deployment baseline")
    return validate_market(read_json(path), time.time_ns() // 1_000_000, previous)
