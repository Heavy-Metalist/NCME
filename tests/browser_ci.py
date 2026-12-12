"""Run browser regressions with runner Chrome, loopback and synthetic data only."""
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import market_engine as engine
from market_input import validate_market
from test_market import feed


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def prepare(root):
    for name in ("index.html", "style.css", "app.js", "tests/browser.html", "tests/snapshot.js"):
        (root / name).parent.mkdir(exist_ok=True)
        shutil.copyfile(ROOT / name, root / name)
    shutil.copytree(ROOT / "assets", root / "assets")
    now = time.time_ns() // 1_000_000
    data = validate_market(feed(now), now)
    periods = engine.build_period_valuations(data)
    values = engine.build_market_valuations(data, periods)
    with patch.object(engine, "OUTPUT_FILE", root / "data/market.json"):
        engine.export_market_data(data, values, engine.build_price_history(data),
                                  engine.build_market_trends(periods, values), periods)


def run():
    chrome = shutil.which("google-chrome") or shutil.which("chromium")
    if not chrome:
        raise SystemExit("Chrome required")
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp) / "site"
        root.mkdir()
        prepare(root)
        handler = partial(QuietHandler, directory=root)
        with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
            threading.Thread(target=server.serve_forever, daemon=True).start()
            with tempfile.TemporaryDirectory() as profile:
                subprocess.run(["node", str(ROOT / "tests/chrome.mjs"), chrome,
                                f"http://127.0.0.1:{server.server_port}", profile],
                               timeout=50, check=True, env={**os.environ, "HOME": profile})
            server.shutdown()


if __name__ == "__main__":
    run()
