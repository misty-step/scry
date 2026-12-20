# Scry Slice #3: Idempotent Readwise Reader v3 Document Sync

## Why
Scry `v0.12.0` shipped Readwise v2 *Highlights* sync (`/api/v2/export` in `edge/src/readwise.ts`), but Phaedrus's 190+ saved articles and essays live in **Readwise Reader v3 Documents** (`/api/v3/list/`). Extending the existing encrypted Readwise connector in `edge/src/readwise.ts` to sync Reader v3 documents lets learners pull their saved reading list straight into Scry Topics for study and Socratic recall without duplicate items or lost FSRS history.

## User Story
As a signed-in Scry learner who already connected (or connects) a Readwise token in Settings (`https://scry.mistystep.io`):
1. **Unified Readwise connection:** Reuse the existing encrypted BYO Readwise access token (zero second token field, zero token echo in HTML/JSON/logs). Let the learner toggle or include **Reader saved articles** alongside **Highlights** (defaulting cleanly so existing highlight sync keeps working seamlessly).
2. **Idempotent Reader v3 document import (`/api/v3/list/`):**
   - Fetch non-deleted Reader documents (`location` in `new`/`later`/`archive`, excluding noisy RSS feed firehose unless explicitly saved) paginated cleanly via `nextPageCursor` and incremental `updatedAfter`.
   - Store each imported article as a grounded Scry source/topic item keyed by stable `(user_id, external_id)` with title, author, source URL, summary/excerpt, and saved notes — ready for Scry's existing Study/Drafting flow.
3. **Zero duplicates & FSRS history preserved:** Repeat syncs update changed titles/notes/summaries cleanly while leaving existing cards' FSRS scheduling (`stability`, `difficulty`, `due`, `review_history`) completely untouched.
4. **Honest errors & rate-limit resilience:** Handle `401` revoked token, `429` Retry-After, and partial pagination interruptions cleanly without corrupting prior sync watermarks or hiding the last successful sync timestamp.

## Verification
- Automated tests prove v2 Highlights + v3 Reader Documents coexist idempotently, exclude un-saved RSS firehose, preserve FSRS history on repeat sync/updates, redact tokens everywhere, and recover cleanly from mid-pagination `429`/`500` failures.
- Independent blind review tests initial sync + FSRS review + repeat sync with updated Reader document + `429`/revoked recovery on desktop (`1280px`) and mobile (`390px`) in Light and Dark modes.
- Release live to `https://scry.mistystep.io` with bumped semver tag, explicitly verifying the live Cobalt Globe hero and Delphi-frieze FAQ footer stay untouched (`v0.11.1` baseline preserved).
