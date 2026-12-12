# NCME
Commodity market analytics platform for New Constance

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
at least 10 items, 20 trades, 10 historical rows, a shop list and a sale
in the last seven days. Reject a generation time older than the deployed
snapshot or a drop exceeding 80% in item, trade or seven-day sale counts.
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
