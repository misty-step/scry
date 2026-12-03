---
proof: property
check: go test -count=1 ./internal/web -run 'TestUX_F14_'
covers: internal/web internal/app cmd/scry
---
# Sign-in never leaks demo credentials

The demo account's email and password never appear on `/signin`, before or after a failed attempt, and never in the startup or seed logs. The seeded account still works for anyone who reads the constants in the code.
