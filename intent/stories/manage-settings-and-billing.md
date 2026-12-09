---
surface: https://scry.mistystep.io/settings
covers: [internal/web]
checks:
  - test: go test -p 2 -count=1 ./internal/web -run 'TestS106_4_NavHasFourPrimaryDestinations|TestStudyCraft_SettingsContainsBilling'
---
# Find Billing in Settings

## Journey

Open Settings, select Billing and compare the plan details with those reached from the billing bookmark.

## Contracts

Study and Topics are the two main destinations ([LEARN-4]). Create sits in the Topics header and Settings in the footer. Settings opens with General and Billing sections. My plan, allowance, payment history and plan actions live under Billing, and the `/billing` bookmark still opens that section. The footer keeps Sign out. Feedback stays fixed in the lower-right corner.

General manages theme, study profile, API tokens, reminders, export and recently removed items. Theme changes apply immediately and the last deliberate choice survives a reload. Tokens show their secret once, can be revoked, and stay scoped to the learner’s Library and Study. Billing discloses charges, remaining allowance, trial end, card management, history, top-ups and cancellation under the [paid allowance contract](../invariants/paid-allowance-and-provider-modes.md).
