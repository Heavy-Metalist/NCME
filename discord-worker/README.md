# NCME Discord market application

Deploy **only `worker.mjs`** to the existing `ncme-discord` Cloudflare Worker.
It is a standalone ES module using Web Crypto and Fetch. There is no Gateway
connection, database, scheduled job, public publish route or bot credential on
the Worker. The local publisher can exit as soon as the dashboard is posted.

## Configure and deploy

1. In Discord Developer Portal, select the private NCME application. Under
   General Information, locate the application ID and public verification key.
   Use Discord Developer Mode to copy the authorized server and text channel
   IDs. Keep snowflakes as strings.
2. In Cloudflare Workers & Pages → ncme-discord → Settings → Variables and
   Secrets, set these bindings for production. Replace the placeholders only
   in Cloudflare. Use encrypted secret bindings to keep the values out of
   source and ordinary configuration displays.

   | Binding | Placeholder |
   | --- | --- |
   | `DISCORD_APPLICATION_ID` | `<APPLICATION_ID>` |
   | `DISCORD_PUBLIC_KEY` | `<64_HEX_CHARACTER_PUBLIC_KEY>` |
   | `DISCORD_GUILD_ID` | `<SERVER_ID>` |
   | `DISCORD_CHANNEL_ID` | `<CHANNEL_ID>` |

3. Check that the existing Worker supports module syntax and standard
   Web Crypto Ed25519. Use a current Workers compatibility date. Record the
   current deployment version for rollback. Disable request-body capture,
   debug tracing and unnecessary invocation logging. Never log Discord
   headers, interaction payloads, response bodies or environment values.
4. Use **Edit code** to replace the Worker entry module with the contents
   of `worker.mjs`. Save and deploy. Keep the HTTPS interactions path
   reachable by Discord without a login screen, redirects or body rewriting.
   Do not add tokens to the URL. No Cloudflare API credentials are needed.
5. In Discord General Information, set **Interactions Endpoint URL** to
   `https://<WORKER_HOST>/interactions` and save. Discord checks a signed
   PING and may send deliberately invalid signatures. PING has no guild
   context requirement. Invalid signatures return HTTP 401. If verification
   fails, check the deployed version, binding names, public key and path.
   A normal browser GET returns HTTP 405.

## Publish the dashboard once

Use a regular guild text channel. Keep the channel read-only for members
and give the NCME bot **View Channel**, **Send Messages**, **Embed Links**, **Attach Files**
and **Read Message History** for verifying edits. Administrator, Manage Messages, privileged
intents and slash commands are unnecessary. Test with an ordinary member
who can view and interact in that channel.

Run the following inside `discord-worker/` on a trusted operator machine
with Node.js 22+ and built-in Fetch. Use the same application, guild and
channel environment bindings as above. The local CLI uses the bot's existing
credential through `DISCORD_BOT_TOKEN` in the publisher process environment
only. Use a local secret manager's process injection. Never put credentials
in command arguments, chat, shell history, source files, screenshots, CI
logs or the Worker. Avoid shell tracing. The CLI has no credential prompt.

- For the first post, run `node publish.mjs create` once. The publisher checks
  the bot identity and channel's guild before posting an ordinary persistent
  message. An authorized moderator can optionally pin it.
- Copy the message ID from Discord. For later changes run
  `node publish.mjs update <MESSAGE_ID>` with the actual ID. This edits the
  bot's message in place. Check the target message before editing.
- Each create makes a new message. After a timeout, check the channel
  before retrying to avoid duplicate dashboards. End the publisher session
  after use. Do not leave a local process running.

## Verify and operate

For an existing installation, redeploy only `worker.mjs` with the same
bindings. Leave the permanent dashboard in place. Start a fresh session
from it to see the new controls.

## Private tools

Each public dashboard button opens a separate private session. Use the
four section buttons to switch tools and Main Menu to reset the message.
Discord controls the background and layout of native embeds. The gold
accent and the navy PNG chart use the website palette.

- **Price History** opens on the most traded commodity by seven-day
  transaction count. Search for a name, choose a result and switch between
  today (1D), seven or thirty UTC days and all published history. Dots
  represent observed daily VWAP in v2. Lines stop at missing days. Range
  extrema use the published daily highs and lows. Current valuation is
  the selected period, defaulting to 30D. ALL shows the 30D quote. Period changes come from the corresponding published period,
  with N/A for missing comparisons and no invented all-time comparison.
- **All Commodities** shows ten quotes per page, defaulting to 30D. Test both
  alphabetical and numeric directions, Buy/Sell, 1D/7D/30D/90D/ALL, search
  and Clear Search.
  Missing prices sort last. New snapshots can move rows between pages.
- **Trending** displays the four published rankings in their original order.
  Counts, volume changes and price changes come directly from NCME.
- **Trade Calculator** defaults to Iron Ingot if present. Select a commodity,
  use a preset or enter 1 to 1,000,000,000 whole items. The total uses the
  selected period and side (default 30D Buy) before display rounding.
  Both tools label sales, asking prices and purchase offers. Without sales,
  Buy uses the mean best open ask and Sell uses the mean best open bid.
  Opposite-side prices never substitute for unavailable values.
  Multiply the total by nine and round up to a whole coin, then split by
  729, 81, 9 and 1. GB, GI, GN and GC represent gold blocks, ingots,
  nuggets and coins. Details include the decimal GN reference.

Search accepts a case-insensitive name fragment of up to 48 characters.
Only enter commodity names. The private control IDs carry filter settings
and short item references. Search result menus page at 25 options. No user
session data is stored. If a selected ID disappears or becomes ambiguous,
search again.

## Chart delivery and smoke test

Ordinary messages use type 4 with ephemeral flag 64, then type 7 updates.
Price views with data defer with type 5 and flag 64 for a dashboard click,
or type 6 for an existing ephemeral message. The Worker uses `waitUntil`
and a local indexed PNG encoder with native CompressionStream. It edits
Discord's original response via multipart PATCH using the signed request's
short-lived interaction token. No bot credentials are needed on the Worker.
Disable outbound URL logging/tracing because Discord includes this token in
the interaction webhook path. The Worker never logs the URL or follows
redirects. Each image edit supplies exactly one new attachment. All other
views explicitly clear attachments. If upload fails the Worker attempts a
text-only embed with the range controls. If Discord rejects both edits,
start another session and check permissions.

After deployment, verify a chart appears in Discord and changing the range
replaces it. Check a commodity with no trades, switch to another tool and
confirm no previous image remains. Try two accounts and check that all edits
stay private. Local runtime tests cannot verify production permissions,
network latency or Discord client layout.

Only signed buttons, select menus and modal submissions from the configured
application, server, channel and bot author are accepted. Search and
updates require an ephemeral source message. Signatures cover the original
timestamp and bytes.
The age window is five minutes with 30 seconds of future clock tolerance.
There is no replay database. A valid replay inside that window can repeat
a read but cannot publish or edit a dashboard.

The only Worker data source is
`https://heavy-metalist.github.io/NCME/data/market.json`. Redirects are
rejected. The Worker accepts legacy v1 and VWAP v2 with a 30D primary quote and uses the
last published snapshot, which may be old while scheduled collection is
disabled. The fetch has a 1.5-second timeout to leave time within Discord's
three-second response window. Failures produce a generic private message.
Follow the [v2 release and rollback sequence](../README.md#compatible-release-order).
The footer identifies the snapshot time. Legacy v1 medians are labelled. Each data
view fetches the published snapshot again, with redirects blocked.
A moderator can remove the dashboard separately.

## Offline tests

Run `node --test worker.test.mjs` in this directory. Tests generate temporary
Ed25519 keys and mock network calls. They do not publish anything, use
production credentials or contact the market.

See the [security runbook](../SECURITY.md) for dashboard verification, logging, replay limitations and rollback.
