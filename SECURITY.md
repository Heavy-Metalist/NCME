# NCME release and recovery runbook

## Review gates

After the first successful PR run, require **NCME security and regression tests**
from the GitHub Actions app on main. This is the single job check in
**NCME pull request validation**. Do not require the manual sync or deployment
jobs. Require independent review, dismiss stale approvals, block force pushes
and restrict the github-pages environment to main. The operator must configure
and verify these controls separately. Review workflow changes before approving
runs. Never expose production secrets to PR jobs.

Run from the root with Python 3.12, Node 24 and installed Chrome or Chromium.

    python -m unittest discover -s tests -v
    node --test discord-worker/worker.test.mjs
    python tests/browser_ci.py

Browser tests serve temporary synthetic fixtures on loopback. CI also runs
Node syntax checks. No test needs upstream market access. Review weekly
Dependabot action updates against the signed release, full commit SHA,
transitive actions and permission changes before accepting them.

## Release boundaries

Follow the [release sequence](README.md#compatible-release-order). Preserve
the manual main guard. A skipped cron run does no collection. Validate the
private input (32 MiB maximum) and the published baseline separately. The
export, staging, browser and Worker share a 4 MiB decoded snapshot ceiling.
Watch export size and runtime costs as it grows. Before changing the limit,
test worst-case memory and latency, update readers first, then the publisher.
Never truncate the snapshot. Include new public files or schema fields in
the explicit staging rules only after privacy review. Keep raw feeds out of
artifacts, commits, tickets and logs. A single contributor's aggregate can
equal their price. The existing policy remains pending operator review.

Chart.js 4.4.9 is the unchanged dist/chart.umd.js from the chart.js npm
tarball with its MIT notice in assets/chart-LICENSE.md. For upgrades verify
the package integrity against npm, review the distribution and license,
update the filename, staging list, SHA-384 integrity in index.html and tests.
The Pages meta CSP cannot set frame-ancestors or HTTP security headers.
Keep scripts local and avoid inline handlers.

## Failed sync, baseline recovery and rollback

1. Suspend manual runs. Record the last healthy deployment ID, source commit,
   artifact digest, snapshot UTC time, aggregate counts and Worker version.
   Inspect aggregate diagnostics only. A transient Pages error calls for a
   retry after access returns. Never substitute an empty or guessed baseline.
2. For a missing or corrupt baseline, locate the last verified successful
   Pages artifact while available. Verify its digest and provenance against
   the trusted run before extraction. Reject traversal, links, unexpected
   entries and private fields. Validate the matched public bundle in isolation
   with the reviewed staging rules and check its timestamp and counts against
   the last known good release. Obtain independent approval for any rollback
   in time. Keep collection stopped if integrity cannot be established.
3. Normal sync requires a valid baseline. If necessary use a separately
   reviewed, one-time manual recovery workflow on main to republish only
   the verified bundle through the protected Pages environment with the
   same split permissions. Remove that recovery path after verification.
   If no artifact survives, independently authenticate a previous public
   aggregate copy and rebuild its matching reviewed site. Without a trusted
   copy, require an explicit operator-approved rebootstrap review of source
   freshness, counts and privacy before publishing a new baseline. Never
   disable checks in routine synchronization. No recovery bypass is included.
4. For a client regression restore the previous compatible Worker version
   and binding configuration. Revert the affected release by reviewed PR.
   With a healthy baseline, manually run the approved main build with
   force_deploy. This skips only the unchanged-data decision. If the source
   is unhealthy, use the verified bundle recovery path instead.
5. Check published time, counts, charts, quote sources and private navigation
   against the approved release. Confirm normal validation succeeds before
   resuming manual operation. Keep scheduled collection disabled.

## Discord and Cloudflare

Use the [publisher instructions](discord-worker/README.md) on a trusted host.
Supply the bot token only to that process via a secret manager, clear it on
exit and disable shell tracing. Never use command arguments, workflow inputs,
screenshots or source files for secrets. Verify channel overrides and minimum
bot permissions. Check the message ID, bot author and four original controls
before updating. Customized or webhook dashboards may fail verification.
Inspect manually instead of bypassing checks or repeatedly creating messages.
Keep Cloudflare credentials out of the Worker. Revoke and replace any exposed
long-lived credential at its issuer and review access without copying secrets.

Before release verify Cloudflare observability, traces, tail sessions and
log exports. Disable request bodies, headers, debug payloads and full URL or
subrequest tracing. Discord webhook paths contain temporary interaction
tokens. If redaction cannot be guaranteed, disable that telemetry. Use only
aggregate metrics. Signed requests can replay within five minutes with
30 seconds of future skew. There is no durable deduplication. Repeated reads
and private edits consume quota. Discord may omit owner metadata, so keep
ephemeral delivery and guild, member and channel checks enabled.

Monitor request volume, CPU, memory failures, quota headroom, latency, HTTP
429 and 5xx rates and failed chart edits in existing provider dashboards.
Compare against current plan limits. Requests are capped at 256 KiB, market
reads at 1.5 seconds and individual chart edits at five seconds. Check
acknowledgement latency against Discord's three-second deadline. On sustained
abuse restrict channel access or pause interactions under operator control,
review aggregate metrics and restore access after verification.
