# NCME visual review

These Chromium captures use the same previously published aggregate snapshot.
Clock and freshness labels reflect the time of each capture. Review images
stay outside the Pages staging directory.

| View | Before | After |
|---|---|---|
| Desktop · 1440 px | [Original](before-history-1440.webp) | [Redesign](after-history-1440.webp) |
| Mobile · 390 px | [Original](before-history-390.webp) | [Redesign](after-history-390.webp) |

[Directory search](after-items-390.webp) · [Trending](after-trending-1440.webp) · [Calculator](after-calculator-390.webp)

![Price history with all four panels](after-history-1440.webp)

## Discord

[Full-size Worker chart](discord-chart.png) · [Private session preview](discord.webp)

The preview renders signed local test interactions and the actual PNG attachment
with an approximate layout. Discord controls fonts, theme, emoji, button wrapping
and timestamp presentation. No live messages were sent.

![Discord local preview](discord.webp)

[Discord's component documentation](https://docs.discord.com/developers/components/using-message-components)
explains that the V2 flag disables embeds and cannot be removed once set.
The private chart edit, attachment replacement and fallback paths use embeds.
Retaining legacy action rows keeps the same message editable through all tools.
This decision does not imply Discord forbids ephemeral messages or modals in V2.

## Release after approval

1. Merge the consolidated change only. The standalone uploads in #15 and #16
   contain the same JPEG. Adding it separately would violate exact staging.
   The [PNG](../../assets/ncme-logo.png) preserves its decoded pixels.
2. Follow the [security runbook](../../SECURITY.md). Manually publish from main
   with force_deploy enabled. Verify the header, favicon, charts and refresh.
3. Release discord-worker/worker.mjs with the existing bindings. Check private
   chart replacement, search, payment and navigation with two users.
4. Optionally select the same PNG for the application icon and bot avatar
   in Discord's Developer Portal. No message migration, credentials, bot
   permission changes or dashboard publication are required.

The previous Worker and Pages versions remain compatible with the same snapshot.
