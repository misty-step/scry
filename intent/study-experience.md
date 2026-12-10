# Study Experience — Fast, Visual, and Calm

Studying in Scry feels instantaneous, visually distinctive, and unmistakable on both desktop (`1440×900`) and mobile (`390×844`).

- **Instant pacing without state bugs:** Prefetch the next card and apply Snooze optimistically so moving to the next card or snoozing feels immediate. Rolling back a failed Snooze never breaks controls or discards text the learner typed after snoozing, session progress counts stay accurate, and typed drafts never leak across cards.
- **One clear stuck action:** Offer a single unambiguous way to get taught or reveal the answer (never competing "I don't know" vs. "Just tell me" buttons, and never landing on a "Not here" error page).
- **Animated minimum-text diagrams in Study:** Asking to be taught inside a live study session renders a generous, visually forward animated diagram in Scry's own aesthetic (dither/editorial craft, minimum text, crisp typography) with a working Replay control that never overlaps the Feedback button on mobile (`390×844`).
- **Calm motion & clear controls:** Replace plain "Thinking..." text with a subtle animated waveform that never shifts the action row's layout; label mastery stages **Queued**, **Learning**, and **Mastering** (never "Maintaining"); make card progress immediately clear; provide a quiet system-default theme icon toggle with crisp hover/press states and zero eyebrow kickers.
- **Note for builders:** Inspect existing branch `origin/feat/study-animated-diagrams-speed` (PR #608) first — adopt what is solid, fix all edge-case bugs cleanly, and keep all Go and browser tests passing.
