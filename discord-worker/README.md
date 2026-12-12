# NCME Discord Worker · Phase 2A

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

For an existing Phase 1 installation, redeploy only `worker.mjs` with the
same bindings. Leave the permanent dashboard in place.

Click all four buttons in Discord. The dashboard should remain in the
channel and only the clicking user should see each reply. Price History
reports daily record count, All Commodities reports item count, Trending
reports the seven-day active count and Trade Calculator explains the price
unit. Detailed tools are deferred. Replies allow no mentions and include
no links or free text from market data.

Each dashboard click starts a new ephemeral message (type 4, flag 64).
Use the buttons beneath that message to switch sections in place (type 7).
The highlighted button shows the selected section and can retry a failed
lookup. Close Session replaces the private content and removes the controls
without a market request. A second member should be able to navigate their
own private message independently. Sessions last as long as Discord keeps
the ephemeral message available. The Worker stores no session data.

Only signed button interactions from this application, server, channel and
bot author are accepted. Signatures cover the original timestamp and bytes.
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
