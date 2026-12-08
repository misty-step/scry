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

Study, Library, Create and Settings are the four main destinations. Settings opens with General and Billing sections. My plan, allowance, payment history and plan actions live under Billing, and the `/billing` bookmark still opens that section. The footer keeps Sign out. Feedback stays fixed in the lower-right corner.
