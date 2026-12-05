---
proof: property
check: go test -count=1 ./internal/web -run 'TestS106_4_NavPrioritizesStudyAndKeepsEveryDestination|TestStudyCraft_SettingsContainsBilling'
covers: internal/web
---
# Find Billing in Settings

Study has priority in the header, with Settings alongside More for Library and Create. Settings opens with General and Billing sections. My plan, allowance, payment history and plan actions live under Billing, and the `/billing` bookmark still opens that section. I can also reach Billing or sign out from the footer.
