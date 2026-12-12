---
surface: https://scry.mistystep.io/study
covers: [internal/web, internal/app, internal/store]
checks:
  - test: go test -count=1 ./internal/web -run 'TestUX_F1_|TestFB1_Feedback|TestFB1_FailingTarget|TestFB1_SlowTarget|TestFB1_NoEventWithout'
---
# Deliver signed feedback to Overmind

## Journey

Open Feedback from a signed-in page, inspect the captured preview and send a note. Observe delivery and retry against a test receiver.

## Contracts

From any signed-in page I can open Feedback from a fixed lower-right control that stays reachable mid-scroll. On phones with a Study illustration, Feedback shares the navigation row to keep the picture, caption and controls clear. On open, it snapshots the pre-dialog viewport and prepares a full-page option for the same document state. The browser renders the preview locally, excluding private fields, form values and remote media. The viewport is selected by default. I can toggle full page, inspect the preview or detach it before sending.

With a configured target and signing secret, one committed submission creates one `feedback.created` outbox row in the same transaction. The configured Overmind receiver verifies HMAC-SHA256 over the exact stored JSON and deduplicates by event ID. The sender acknowledges the learner before attempting delivery, retries across restarts with capped backoff and records terminal failure after ten attempts. No screenshot bytes, email address, bearer token or secret appear in the event. Without the complete settings pair, feedback still saves locally. [FB-1](../overview.md#user-stories) and the [wire contract](../../SPEC.md#fb-1--feedback-events-to-chimera) define the transport. The historical intent ID retains the original receiver name.
