# NCME Discord Worker · Phase 2B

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
and give the NCME bot **View Channel**, **Send Messages** and **Read Message
History** for verifying edits. Administrator, Manage Messages, privileged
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

Each dashboard click starts a private response (type 4, flag 64). All
subsequent section and page changes update that message in place (type 7).
Main Menu resets the view to the four private section buttons without
fetching data. The dashboard should remain unchanged for other members.

All Commodities opens on page one in alphabetical order with 7D selected.
Check Previous and Next, both alphabetical and price directions, and 1D,
7D and 1M. Each page contains up to ten commodities. The Worker reads
`stack_price` and `price_change` from the published `period_valuations`
keys 1, 7 and 30. Missing values display as N/A. Missing prices sort last
in both price directions. A missing 30-day comparison is expected.

Search opens a Discord modal (type 9) for a case-insensitive name fragment
of up to 48 characters. Blank input or Clear Search resets the filter.
Use commodity names only. The normalized filter, period, order and page
travel in the private component IDs. No sessions are stored on the Worker.
Pages reflect the latest published snapshot on each interaction. Results
can shift when prices or available commodities change. Reopening All
Commodities from the navigation resets the browser to its defaults.

Price History, Trending and Trade Calculator retain their preliminary
summaries. No links, mentions or shop metadata are included in responses.
During outages, use the private navigation to retry or return to Main Menu.

Only signed buttons and search modal submissions from the configured
application, server, channel and bot author are accepted. Search and
updates require an ephemeral source message. Signatures cover the original
timestamp and bytes.
The age window is five minutes with 30 seconds of future clock tolerance.
There is no replay database. A valid replay inside that window can repeat
a read but cannot publish or edit a dashboard.

The only Worker data source is
`https://heavy-metalist.github.io/NCME/data/market.json`. Redirects are
rejected. The Worker checks the v1 summary and price units and uses the
last published snapshot, which may be old while scheduled collection is
disabled. The fetch has a 1.5-second timeout to leave time within Discord's
three-second response window. Failures produce a generic private message.
For rollback, restore the previous Worker version and matching bindings.
A moderator can remove the dashboard separately.

## Offline tests

Run `node --test worker.test.mjs` in this directory. Tests generate temporary
Ed25519 keys and mock network calls. They do not publish anything, use
production credentials or contact the market.
