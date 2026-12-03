---
proof: property
check: go test -count=1 ./internal/web -run 'TestUX_F5_|TestUX_F6_|TestUX_F9_|TestUX_F12_|TestUX_F13_'
covers: internal/web
---
# Manage the library and its cards

Every card has the same quiet Copy ID, with no boxed reference chip. Edit card, Snooze and Delete look and act the same whether the card is waiting or in review. Library, Create, Billing, Settings, Done and the Knowledge Map share one display title at the same size and offset. When a session ends, Done says "Next review" in plain words, without algorithm jargon.
