"""Build the Pages artifact from a closed list of regular, public files."""
import re
import shutil
from pathlib import Path

from market_engine import METHODOLOGY, validate_aggregate_bounds
from market_input import (MAX_MARKET_BYTES, PUBLIC_BASES, PUBLIC_ITEMS, InvalidMarket,
                          read_json, require, utc_date)


ASSETS = {"ncme-logo.png", "items.js", "items.svg", "chart-4.4.9.js", "chart-LICENSE.md"}
ROOT_FILES = {"app.js", "index.html", "style.css"}
ITEM_FIELDS = {"id", "name", "reference_quantity", "unit_price", "stack_price",
               "transactions_7d", "volume_7d", "turnover_7d", "price_change_7d",
               "volume_change_7d", "transaction_change_7d"}
QUOTE_FIELDS = {"unit_price", "stack_price", "volume", "turnover", "transactions", "price_change"}


def fields(record, allowed, text=()):
    require(isinstance(record, dict) and set(record) == allowed and all(
        key in text or value is None or type(value) in (int, float)
        for key, value in record.items()), "Unexpected public record")


def public_snapshot(path):
    data = read_json(path, MAX_MARKET_BYTES)
    require(isinstance(data, dict) and set(data) == {
        "version", "source", "generated", "currency", "reference_quantity", "valuation_days",
        "methodology", "summary", "items", "history", "period_valuations", "listing_averages", "trends"
    }, "Unexpected public schema")
    require(data["version"] == 2 and data["source"] == "Settlers Market"
            and data["currency"] == "GN" and data["reference_quantity"] == 64
            and data["valuation_days"] == 30 and type(data["generated"]) is int,
            "Invalid public metadata")
    require(data["methodology"] == METHODOLOGY, "Unexpected methodology")
    fields(data["summary"], {"registered_items", "active_items_7d", "total_transactions",
                             "transactions_7d", "volume_7d", "turnover_7d", "historical_points"})
    names = {}
    for item in data["items"]:
        fields(item, ITEM_FIELDS, {"id", "name"})
        key, name = item["id"], item["name"]
        if key in PUBLIC_ITEMS:
            require(name == PUBLIC_ITEMS[key], "Unexpected item label")
        else:
            prefix, digest = (key.rsplit("#", 1) if "#" in key else ("", key.removeprefix("ncme:")))
            require((prefix in PUBLIC_BASES or key == "ncme:" + digest)
                    and re.fullmatch("[a-f0-9]{20}", digest)
                    and name == "Custom item " + digest[:10], "Unexpected custom item")
        names[key] = name
    require(len(names) == len(data["items"]) == data["summary"]["registered_items"] > 0,
            "Invalid public catalog")
    require(set(data["trends"]) == {"most_traded", "top_gainers", "top_losers", "rising_demand"},
            "Unexpected rankings")
    for ranking in data["trends"].values():
        for item in ranking:
            fields(item, ITEM_FIELDS, {"id", "name"})
            require(names[item["id"]] == item["name"], "Unexpected ranking name")
    require(data["history"].keys() == names.keys(), "Invalid history")
    for records in data["history"].values():
        for record in records:
            fields(record, {"date", "price", "low", "high", "volume", "transactions", "turnover"}, {"date"})
            utc_date(record["date"])
    require(set(data["period_valuations"]) == {"1", "7", "30", "90", "all"}, "Invalid periods")
    for days, quotes in data["period_valuations"].items():
        require(quotes.keys() == names.keys(), "Invalid period catalog")
        extra = {"volume_change", "transaction_change", "previous_transactions"} if days == "7" else set()
        for quote in quotes.values():
            fields(quote, QUOTE_FIELDS | extra)
    for key, listing in data["listing_averages"].items():
        require(key in names and listing and set(listing) <= {"ask", "bid"}
                and all(type(x) in (float, int) for x in listing.values()), "Unexpected listing")
    validate_aggregate_bounds(data)


def check_directory(directory, allowed, folders=(), exact=False):
    require(directory.is_dir() and not directory.is_symlink(), "Invalid directory")
    entries = list(directory.iterdir())
    if exact:
        require({e.name for e in entries} == allowed, "Incomplete artifact")
    for entry in entries:
        require(entry.name in allowed and not entry.is_symlink()
                and (entry.is_dir() if entry.name in folders else
                     entry.is_file() and entry.stat().st_nlink == 1), "Unsafe artifact entry")


def check_tree(site, exact):
    check_directory(site, ROOT_FILES | {"data", "assets"}, {"data", "assets"}, exact)
    for folder, allowed in (("data", {"market.json"}), ("assets", ASSETS)):
        if exact or (site / folder).exists():
            check_directory(site / folder, allowed, exact=exact)


def stage(root):
    site = root / "_site"
    if site.is_symlink() or site.exists():
        check_tree(site, False)
        shutil.rmtree(site)
    site.mkdir()
    for folder, allowed in (("assets", ASSETS), ("data", {"market.json"})):
        check_directory(root / folder, allowed, exact=True)
        if folder == "data":
            public_snapshot(root / "data/market.json")
        (site / folder).mkdir()
        for name in allowed:
            shutil.copyfile(root / folder / name, site / folder / name)
    for name in ROOT_FILES:
        source = root / name
        require(source.is_file() and not source.is_symlink() and source.stat().st_nlink == 1,
                "Unsafe site input")
        shutil.copyfile(source, site / name)
    check_tree(site, True)
    public_snapshot(site / "data/market.json")


if __name__ == "__main__":
    try:
        stage(Path.cwd())
    except (InvalidMarket, OSError, TypeError, KeyError, AttributeError, ValueError):
        raise SystemExit("Unsafe or incomplete Pages artifact") from None
