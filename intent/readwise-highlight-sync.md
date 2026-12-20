# Scry Slice #2: Idempotent Readwise Highlight Sync (BYO Token)

## Why
Phaedrus keeps 190+ saved articles and highlights in Readwise Reader, and wants Scry to pull his highlights straight into his private library without duplicate cards, without wiping FSRS review history on re-sync, and without leaking his Readwise token.

## User Story
As a signed-in Scry learner on desktop or phone (`https://scry.mistystep.io`):
1. **BYO Readwise token in Settings:** Under Settings / Import, the learner can paste their personal Readwise access token (stored encrypted/scoped strictly to their account — never echoed back in HTML, JSON responses, logs, or API keys lists; clear `Disconnect` / `Replace token` controls).
2. **Idempotent highlight sync (`Sync now`):** Fetching from Readwise's official Export/Highlights API imports highlighted passages into Scry Topics and draft/active cards cleanly, attributing each item to its source title, author, URL, and Readwise highlight ID (`external_id`).
3. **Zero duplicates & FSRS history preserved:** Re-running `Sync now` is strictly idempotent:
   - Already-imported highlights (matched by stable `(user_id, external_id)`) are never duplicated and their existing FSRS scheduling state (`stability`, `difficulty`, `due`, `review_history`) is untouched.
   - Updated highlight text or notes update the stored note/source cleanly without resetting FSRS progress.
   - New highlights since the last `updatedAfter` cursor import cleanly into the matching Topic (queued for Study / Socratic drafting).
4. **Honest errors & preview boundary:** Invalid/revoked tokens, rate limits (`429`), or network failures show a clear, actionable message without partial corruption. In `PREVIEW=1` tests, use a clean injected fixture endpoint (never ship test shortcuts when `PREVIEW=0`).

## Verification
- Automated tests prove idempotency across repeat syncs, FSRS stability/history preservation when a highlight note is edited, token non-echo/secret redaction across responses, and clean `401`/`429` error handling.
- Independent blind review tests connecting a token, running initial sync, reviewing a card to advance FSRS state, re-syncing an updated highlight (confirming 0 duplicates + preserved FSRS schedule), and disconnecting the token on desktop (`1280px`) and mobile (`390px`) in Light and Dark modes.
- Release live to `https://scry.mistystep.io` with bumped semver tag and live `/api/health` check (preserving the restored Cobalt Globe hero and Delphi-frieze FAQ footer!).
