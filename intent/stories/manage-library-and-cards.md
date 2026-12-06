---
surface: https://scry.mistystep.io/library
covers: [internal/web]
checks:
  - test: go test -count=1 ./internal/web -run 'TestUX_F5_|TestUX_F6_|TestUX_F9_|TestUX_F12_|TestUX_F13_'
---
# Manage the library and its cards

## Journey

Inspect a card in Library and Study, then use its actions while waiting and after answering. Finish the session and read the next review time.

## Contracts

Every card has the same quiet Copy ID, with no boxed reference chip. Edit card, Snooze and Delete look and act the same whether the card is waiting or in review. Library, Create, Settings, Done and the Knowledge Map share one display title at the same size and offset. When a session ends, Done says "Next review" in plain words, without algorithm jargon.
