---
surface: https://scry.mistystep.io/library
covers: [internal/web, internal/store, internal/app]
checks:
  - test: go test -count=1 ./internal/web ./internal/store -run 'TestUX_F10_|TestStory_MAP1_'
---
# Browse the connected Knowledge Map

## Journey

Select a parent with cards in child concepts. Follow a prerequisite, inspect its preview and switch to the outline by keyboard.

## Contracts

In Library I can follow real connections between concepts in the Knowledge Map. Selecting a concept shows the prerequisite and downstream paths and opens details with links I can jump to, questions I can preview, and an action to study that concept. I can move between concepts by keyboard, search by title, filter by mastery, pan and zoom, fit the whole graph, or switch to an outline with the same details.

A parent folder includes the cards, and the cards due today, of every concept beneath it. A folder whose cards live in sub-concepts shows their count, and a screen reader hears how many cards sit in sub-concepts. The mastery labels reflect scored review history, FSRS stability and due dates.
