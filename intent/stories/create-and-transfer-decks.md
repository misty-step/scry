---
surface: https://scry.mistystep.io/create
covers: [internal/starter, internal/deck, internal/ai, internal/app, internal/store, internal/web]
checks:
  - test: go test ./internal/starter ./internal/deck ./internal/store ./internal/web -run "Test.*(Starter|FavoriteBook|S106_2|S106_3|Readwise|Export|Import|Draft)"
---
# Build and transfer a study library

## Journey

Start from an empty library, add a starter set, draft from a book, and round-trip the library through export and import.

## Contracts

Empty Study offers starter sets and AI creation in place. The shelf offers about 30 sets, starting with NATO, mental models, kitchen numbers and world geography, with exact-text sets such as the Creeds lower down. Adding a set confirms without a reload or jump and exposes Start studying.

Create accepts a topic, question, book, notes or up to 16,000 characters of Markdown or prose. Cmd/Ctrl+Enter drafts an atomic idea outline tailored to the study profile and metered to the allowance. Start by teaching from the first useful idea without saving the draft as cards. Let the learner keep the example or open the outline to approve all or individual cards. Test drafts come from fixtures. Structured Anki basic/cloze, UTF-8 CSV/TSV and Markdown imports land directly with an imported count and no allowance cost. The upload cap is 20 MiB with bounded decompression, HTML becomes text and media is skipped. Unstructured Markdown enters drafting. Readwise archives preserve source provenance as defined in the [topology contract](../knowledge-topology.md).

Settings exports Markdown, CSV or JSON on any plan state. Markdown and CSV round trips preserve idea, question, answer and exact flag. JSON exports owned data with credentials redacted. See [S106-2 and S106-3](../overview.md#user-stories) for format details.
