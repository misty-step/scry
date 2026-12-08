---
surface: https://scry.mistystep.io/settings
covers: [internal/webpush, internal/app, internal/store, internal/web]
checks:
  - test: go test ./internal/webpush ./internal/app ./internal/web -run "Test.*(Push|Reminder|OfflineShell)"
---
# Receive private review reminders

## Journey

Opt in on one device, set a local reminder time and threshold, test delivery, and turn reminders off.

## Contracts

HTTPS Web Push is opt-in and device-specific. A supported iOS device enrolls from the installed home-screen app. Settings defaults to 09:00 local time (UTC fallback) and one scheduled review. Scheduled delivery uses the selected local hour, one durable claim per day and rolling 24 hours, and suppresses repeated successful sends for an unchanged backlog. The test button works independently of the due threshold and is rate-limited to once per minute.

Disabling clears subscriptions, confirmed permission revocation or provider expiry prunes devices, and exported data excludes push credentials. Per-user restore retains the schedule and requires fresh enrollment. When offline, the service worker shows a public offline notice and serves no private review or library cache. [Delivery semantics](../../README.md#feedback-and-web-push) define the available settings and re-enrollment behavior.
