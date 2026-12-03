---
proof: property
check: go test -count=1 ./internal/web -run 'TestUX_F10_|TestStory_MAP1_'
covers: internal/web internal/store
---
# Browse the Knowledge Map with rollups

In the Knowledge Map, a parent folder counts the cards, and the cards due today, of every concept beneath it. A folder whose cards live in its sub-concepts never says "No cards yet", and a screen reader hears how many of its cards sit in sub-concepts.
