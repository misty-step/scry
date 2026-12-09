---
surface: https://scry.mistystep.io/library
covers: [internal/web]
checks:
  - test: go test -count=1 ./internal/web -run 'TestUX_F5_|TestUX_F6_|TestUX_F9_|TestUX_F12_|TestUX_F13_'
---
# Manage the library and its cards

## Journey

Inspect a card in Topics and Study, then use its actions while waiting and after answering. Finish the session and read the next review time.

## Contracts

Wherever a card shows its reference (its own page and its Topics row, never Study), it is the same quiet Copy ID, with no boxed reference chip. Edit card, Snooze and Delete look and act the same whether the card is waiting or in review. Topics, Create, Settings and Done share one display title at the same size and offset. When a session ends, Done says "Next review" in plain words, without algorithm jargon.
