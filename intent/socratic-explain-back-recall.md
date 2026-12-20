# Scry Socratic Explain-Back & Adaptive Skip-Placement Recall

## Why
Inspired by the Jane Street Socratic Tutor & cognitive recall studies in our Supercortex archive (`X:2119380660288999692`, `X:2126270121169842204`), passive flashcard reveal leaves hidden comprehension gaps while forcing learners through material they already know. Scry already runs `typesafe/jev-1.16` + `google/gemini-decision-2` + `google/gemini-helium` live on Cloudflare Workers — let's add an opt-in **Socratic Explain-Back & Skip-Placement** mode that upgrades recall depth without complicating everyday FSRS reviews.

## User Stories & Experience
1. **Adaptive Skip-Placement Diagnostic:** When starting a new deck (or clicking *"Test out what I already know"*), Scry runs a fast, **turn-capped** (e.g., max 6–8 probes) adaptive placement check that maps concept mastery (`0–5`) and schedules already-mastered cards out smoothly instead of making the learner grind basics.
2. **Explain-Back Recall Mode:** Alongside normal flashcard reveal, learners can switch on **Explain-Back** — answering in their own words (text or short note) and getting fast, honest gap feedback ("you nailed X, missed Y") before choosing their FSRS rating.
3. **Calibrated System 1 → System 2 Grading (Zero Fake AI):** Use our fast Decision Model (`google/gemini-decision-2`) to score clear pass/miss explain-back answers immediately, escalating to `google/gemini-helium` only when confidence is uncertain or detailed Socratic remediation is needed.

## Acceptance Criteria
- Includes a small deterministic gold evaluation set of explain-back responses verifying accurate pass/partial/miss grading and confidence-gated escalation.
- Zero regression to fast standard FSRS review flows, Better Auth login, Stripe billing, or OS Light/Dark parity on `1280px` desktop and `390px` mobile.
- Verified cleanly on preview before settling live to `https://scry.mistystep.io`.
