# Better Auth Parity, Effortless Review-Queue Triage & Moby Dick Vocabulary Cards

Confirm and complete Scry's Better Auth parity (seamless migration for existing sessions/data, OS Light/Dark), solve Phaedrus's core study blocker with effortless review-queue triage/reprioritization/pruning/concept-bridging, and cleanly add Phaedrus's Moby Dick vocabulary cards (`"quoins"` and `"unctuous"`).

## Hard Safety Boundaries
- **DO NOT** touch, modify, or stop `scry-prod` or `scry-preview` on Hetzner, and **DO NOT** change production DNS (`scry.mistystep.io`).

## Outcomes

1. **Better Auth Parity & Theme Reactivity**
   - Verify and complete Better Auth sign-in/session persistence/sign-out on the Cloudflare Workers + D1 path, with seamless migration preserving existing user sessions, decks, cards, and review history (zero legacy Clerk leftovers in active flows).
   - Confirm universal theme rule: default to OS `prefers-color-scheme`, react live to system theme changes, and maintain sharp contrast in **both Light and Dark themes** across queue triage, study views, and auth modals.

2. **Effortless Review-Queue Triage, Reprioritization, Pruning & Concept-Bridging**
   - Solve Phaedrus's core Scry blocker: when a review queue piles up or contains mixed-value cards, let the learner effortlessly:
     - **Triage & prune:** snooze cards (push out by days/week), archive/retire low-priority cards out of active reviews without losing history, and undo cleanly.
     - **Reprioritize:** boost/pin priority topics or decks so urgent material surfaces first in the review queue without breaking FSRS scheduling invariants.
     - **Bridge struggling cards:** on cards with repeated lapses or explicit "Bridge this" action, provide a concise, grounded AI explanation linking the card's concept to related cards/prior knowledge in the learner's deck (and graceful fallback copy when AI inference is unavailable).
   - Keep queue triage fast, keyboard-accessible, uncluttered, and mobile-friendly (`390px` and `1280px+`).

3. **Moby Dick Vocabulary Cards (`"quoins"` & `"unctuous"`)**
   - Seed/add Phaedrus's Moby Dick vocabulary cards for **`"quoins"`** and **`"unctuous"`** cleanly into his deck/starter flow (accurate literary definitions, Melville/Moby Dick context cue, etymology/mnemonic hint, idempotent seeding so duplicates are never created on repeated runs or migrations).

## Verification & Done Criteria
- Verify tests pass on the Boat worker, including idempotent card seeding, triage state transitions (snooze/archive/boost/pin/undo), and Better Auth session continuity.
- Capture and inspect real screenshots in **both Light and Dark themes** on desktop (`1280px+`) and mobile (`390px`) showing the queue triage controls, concept-bridging view, and the `"quoins"` / `"unctuous"` cards.
- Require an independent blind reviewer with fresh context before merging/releasing.
