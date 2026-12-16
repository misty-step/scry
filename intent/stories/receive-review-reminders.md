---
surface: https://scry.mistystep.io/settings
covers: [internal/webpush, internal/app, internal/store, internal/web]
checks:
  - test: go test ./internal/webpush ./internal/app ./internal/web -run "Test.*(Push|Reminder|OfflineShell)"
---
# Receive private review reminders

## Journey

Opt in on one device, choose a daily time or the next scheduled review and set a threshold, test delivery, and turn reminders off.

## Contracts

HTTPS Web Push is opt-in and device-specific. A supported iOS device enrolls from the installed home-screen app. Settings defaults to 09:00 local time (UTC fallback) and one scheduled review. Daily delivery uses the chosen local hour. Due-time delivery follows the scheduled review time and waits until morning outside the 08:00–21:00 local window. Both enforce one durable claim per local day and rolling 24 hours, recheck availability and suppress repeated successful sends for an unchanged backlog. The test button works independently of the due threshold and is rate-limited to once per minute.

Disabling clears subscriptions, confirmed permission revocation or provider expiry prunes devices, and exported data excludes push credentials. Per-user restore retains the schedule and requires fresh enrollment. When offline, the service worker shows a public offline notice and serves no private review or library cache. [Delivery semantics](../../README.md#feedback-and-web-push) define the available settings and re-enrollment behavior.
