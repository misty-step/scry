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
