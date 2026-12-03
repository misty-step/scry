# Scry implementation specification

[PRODUCT.md](PRODUCT.md) and [DESIGN.md](DESIGN.md) are the product and design contracts. This file records implementation invariants for the shared Study path; [README.md](README.md) maps stories to test commands.

## SCHED-1 and SCHED-2 — Study admission

- Scope 0 is interleaved Study (cap 15); a focused scope includes the owned, live idea and its children (cap 7). The daily budget is ten first presentations per learner-local day, regardless of scope.
- Candidate planning gives eligible FSRS reviews first claim on the existing time and card budget. Only spare capacity can hold introductions. A session's automatic new-card queue is bounded by both remaining daily allowance and scoped active-set headroom.
- Active membership uses the latest **scored** review, unrounded stored stability and the scheduler's state, never due date, practice history, or a separate mastery metric. This app's day-based FSRS-4.5 implementation already has only New and Review states (no intraday learning/relearning steps). A live, non-held card with a scored review is active if its stability is below seven days or its latest scored verdict is Almost/Incorrect.
- Spending a daily introduction and reserving pending headroom happen together under the same SQLite write lock as the admission check. Queue placement costs nothing. A pending first grade reserves a scoped slot, but does not increment `working_set.active`. Reopening it, even on a later day, never spends either budget twice. The durable first-presentation row stays in history; the pending reservation is derived from the unscored card.
- Practice uses the same grading path and records an attempt with `practice=true`. It marks the practice session entry complete but does not change item schedule or scored history, complete a bridge, or spend an introduction. It orders active cards by stability and most recent scored miss, substituting an exact text's earlier eligible lines as needed. Exact-text Again stays a separate transition.
- Study and Done offer due reviews first. With no due reviews and no eligible introductions, they offer active-set practice when the set is nonempty. If the set is full and unseen cards are queued, they also show the pause status and, while daily allowance remains, the session-local override. The override changes only the working-set check. Done continues in the same scope as the completed session.
- The API uses the same planner, presentation lock, and queue eligibility rules. `GET /api/v1/stats?idea=` changes the scope of `working_set`, not `new_cards`; `working_set.new_cards_gated` is a comparison of active count and cap, not of pending reservations, remaining allowance, or a session mode.

## REV-1 and REV-2 — Browser review

- A pending review renders a flat reading sheet with the actual concept path; only a waiting card uses the spoiler-safe subject header. Edits change the displayed question, canonical answer and concept, not the immutable review or its grade.
- The compact comparison shows short text or a complete opening sentence within its text budget. Anything omitted has a labelled same-document destination. The full learner answer preserves line breaks; the exact-text difference and Again refer to the recorded attempt. Only stored exact-text differences identify a specific phrase to underline; model criterion text supplies no reliable highlight span.
- Schedule details disclose the stored local date and scored history. Relative time is computed at rendering; elapsed interval uses the stored due time and last scored review. Both labels share the same rounding. Active-set practice leaves both stored instants unchanged.
- The mobile dock stays above the bottom inset independently of document scrolling. Why and Study materials are closed on arrival; reopening a successful Why uses the existing immutable-review cache. No presentation action changes due-first ordering, API grading, idempotency, or auto-advance.

## FB-1 — Feedback events to Chimera

- Saving feedback with both `SCRY_FEEDBACK_WEBHOOK_URL` and `SCRY_FEEDBACK_WEBHOOK_SECRET` set inserts the `feedback` row and one `feedback_events` row (`status='pending'`) in one SQLite transaction; either both commit or neither does. Without both settings the insert is the feedback row alone and no outbound call is made.
- The stored `body` is the exact JSON sent and signed on every attempt: `id` (random UUID, the receiver's idempotency key), `type` (`feedback.created`), `feedback_id`, `path`, `card_ref` (omitted when empty), `note`, `has_screenshot`, `created_at` (RFC 3339, whole seconds, equal to the feedback's). No other field exists in the wire type.
- The handler writes and flushes its 201 before it signals the delivery loop; the loop also runs at start and every 15 s, one pass at a time per process. Each attempt is one `POST` bounded by 10 s, redirects not followed, `X-Scry-Signature: sha256=<hex HMAC-SHA256(secret, body)>`.
- A 2xx sets `delivered`. Anything else increments `attempts`, records a short reason (`timeout`, `network error`, `HTTP <status>`; never the URL, body or secret) and sets `next_attempt_at` to now + min(30 s × 2^(attempt−1), 1 h). The tenth failure sets `failed` and logs an error; failed and delivered rows are never sent again. A shutdown mid-attempt is not counted.
- `feedback_events` has no foreign key and is not in `userTables`: export, per-user restore and `/api/v1/feedback` never read it, and a restore neither deletes nor re-queues events.
