"""Decide whether a successful market build needs a Pages deployment."""

import os
from pathlib import Path

from market_engine import OUTPUT_FILE
from market_input import MAX_MARKET_BYTES, read_json


def needs_publish(previous, candidate):
    # The dashboard uses the UTC generation day for Today, 7D and 30D.
    # Within one day, a newer timestamp alone is just a feed heartbeat.
    day_ms = 86_400_000
    return (previous["generated"] // day_ms != candidate["generated"] // day_ms
            or {**previous, "generated": candidate["generated"]} != candidate)


if __name__ == "__main__":
    previous = read_json(Path(os.environ["NCME_PREVIOUS"]), MAX_MARKET_BYTES)
    candidate = read_json(OUTPUT_FILE, MAX_MARKET_BYTES)
    publish = needs_publish(previous, candidate) or os.environ.get("FORCE_DEPLOY") == "true"
    print("publish=true" if publish else "publish=false")
