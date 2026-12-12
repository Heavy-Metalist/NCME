# NCME
Commodity market analytics platform for New Constance

## Market prices and freshness

The public NCME v2 snapshot uses completed trades in both directions. Each
payment is a total in gold nuggets. For the [Settlers market](https://wiki.settlers-mc.org/market.html)
sales average, weight each unit price by the item count, divide the sum by
total volume, then multiply by 64. The engine mirrors the official JavaScript
operation order in source order for coin-boundary parity. Turnover sums
actual payments. Daily history includes VWAP, observed low and high per 64,
quantity, transaction count and turnover. Empty periods have null sales
prices. Charts, turnover, volumes, changes and rankings use trades exclusively.

### Price Checker

All Commodities and the Trade Calculator follow the official
[Price Checker](https://wiki.settlers-mc.org/assets/market.js?v=d54d27acf9)
fair-price calculation across all regions. Both start on Buy and 30D.
They support 7D, 30D, 90D and All available trades, plus NCME's 1D.
The selected window applies only to trades. If completed sales exist,
both directions use their VWAP. Otherwise use the following snapshot prices.

| Customer direction | Eligible shops | Contribution per open shop |
| --- | --- | --- |
| Buy | Selling | Lowest asking price per item |
| Sell | Buying | Highest purchase offer per item |

Divide each bundle payment by its item count before selecting the best
price. Average those per-shop prices with equal weight. Only the exact
state `open` qualifies, regardless of inventory or desired quantity.
No eligible price on the selected side means N/A. A Buy only or Sell only
label points to the other direction. Listings never supply percentage changes.
This is a fair-price estimate, without a specific shop or bundle recommendation.

Only the optional v2 field `listing_averages` contains current listing data,
keyed by public commodity ID with optional numeric `ask` and `bid` in GN per
item. An average may reflect one contributor. No shop records, locations,
names, individual bundles or contributor counts are exported. The snapshot
time also applies to listings. A listing-only change triggers publication
when a manual sync runs.

- 1D includes today since 00:00 UTC. 7D and 30D include today and the
  previous six or 29 UTC dates, up to the source generation time.
- The primary item quote and both clients default to 30D. Each period
  has its own unit and stack quote in `period_valuations`. Changes compare
  the preceding equal-length UTC window. If the feed starts too late or
  either price is absent, price change is unavailable.
- The overview activity totals, every `_7d` metric and all ranking quotes
  remain seven-day figures. Percentage rankings require five trades in
  each week. The four initial charts use seven-day transaction counts.
- Compact payments omit zero units. One Gold Block (GB) equals 9 Gold
  Ingots (GI), 81 Gold Nuggets (GN) or 729 Gold Coins (GC). Payable amounts
  use `Math.max(1, Math.ceil(unitPrice * quantity * 9))` for positive quotes
  and quantities. Only the final payment rounds. Price sorting, percentages,
  charts and calculator inputs use numeric values before display rounding.
  The optional nuggets-only payment rounds the payable coin count up to a
  multiple of nine.

The website reads only the published snapshot on load and every five minutes
while visible. A restored or newly visible page checks immediately if overdue.
The source time and age describe the published observation. The next local
check time does not promise a new publication. Failed checks preserve the last
valid data in memory. Discord reads Pages for each market view.

## Compatible release order

1. After approval, manually publish Pages and its additive v2 snapshot
   together. Keep the existing workflow guard. The current v2 Worker ignores
   the optional listing averages and extra sales windows, so it continues
   showing completed sales during this step.
2. Update the [standalone Worker](discord-worker/README.md) with its existing
   bindings. It also reads older snapshots without listings in sales-only
   mode. Old private button IDs still work. No dashboard republication is needed.
3. Check both directions, a listing-only quote, a completed-sale quote and
   the snapshot time in both clients. Open pre-upgrade tabs need one reload
   to pick up the new controls. To roll back, restore the previous v2 Worker
   and matching Pages build. Either v2 client tolerates the other v2 export.

Run `python -m unittest discover -s tests -v` and
`node --test discord-worker/worker.test.mjs`. Serve the repository locally
with `python -m http.server --bind 127.0.0.1` and open
`/tests/browser.html` for mocked refresh and chart regressions.

## Commodity icons

The original pixel artwork in [items.svg](assets/items.svg) and its palette
are dedicated to the public domain under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).
These are stylized representations, not official game textures.

In [items.js](assets/items.js), each row maps a sprite ID and hex color to
one or more market IDs separated by `|`. Bare IDs use the `minecraft:`
namespace. Use the full namespace for mods, for example `example:tin_ingot`.
Exact custom IDs such as `potion#apple cider` take priority over the base
item. Unknown IDs use a muted cube. Keep new sprite shapes within the
16 × 16 grid and use `currentColor` for their main fill.

## Market synchronization safeguards

### Timing and approval

The workflow declares a 15-minute UTC cadence at minutes 07, 22, 37 and 52.
**Automated collection is disabled.** GitHub may show skipped scheduled runs.
Only manual dispatch can start the sync job. Once Settlers confirms permission
for that cadence, remove the manual-only job guard and its comment in
`.github/workflows/market-sync.yml` and update the matching assertion in
`tests/test_market_publish.py` in the same reviewed change. Do not remove
the deployment conditions. All runs share a concurrency group. GitHub may
delay scheduled runs and replace an older pending run with a newer one.

### Publication

After validation, compare the public export with the deployed JSON. Ignore
key order and generation time changes within the same UTC day. A new UTC
date moves the chart windows, so it triggers publication even on quiet days.
The displayed update time reflects the last published snapshot. For frontend
releases with unchanged market data, select `force_deploy` on manual dispatch.
This bypasses only the change check.

The Pages workflow runs `python -m unittest discover -s tests -v`
before downloading data. The runner compares the source with the currently
published NCME snapshot. A failed download, test, validation or build stops
the job before Pages upload. The dependent deployment job requires success.

For local runs, set `NCME_SOURCE` to the private Settlers v1 JSON path
(default `/tmp/market.json`). Set `NCME_PREVIOUS` to a copy of the deployed
public JSON to enable the same rollback and count checks as the workflow.
Run `python market_engine.py`. Keep both inputs outside the website.
Only the validated aggregate export replaces `data/market.json`.

A snapshot may be up to six hours old or five minutes ahead of UTC. Require
at least 10 items, 20 trades, 10 historical rows, a shop list and a completed trade
in the last seven UTC days. Reject a generation time older than the deployed
snapshot or a drop exceeding 80% in item, trade or seven-day trade counts.
These are feed health checks. A market reset or upstream format change
may require review. If the deployed baseline is unavailable, restore access
and retry the manual sync.

Only reviewed entries in `public_items.json` supply public names and exact
IDs. Add new commodities there after checking both fields for identifying
text. Other items remain distinct under neutral labels and deterministic
SHA-256-derived IDs. These IDs support matching across refreshes and are
not secret. Someone who already knows a candidate item ID can test a match.
Shop and player fields are discarded before valuation. Logs contain counts
and fixed diagnostics only. Daily aggregates can reflect a single sale.
