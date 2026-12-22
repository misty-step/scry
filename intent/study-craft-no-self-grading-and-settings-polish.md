# Study Craft, Strict Model-Judged Identity, Cohesive NATO Topic & Elevated Settings

## Why
Direct owner review of live Scry (`https://scry.mistystep.io`) identified six high-leverage opportunities to sharpen Scry's calm editorial focus, enforce its core no-self-grading promise, organize starter knowledge naturally, and bring Settings up to the same visual craft as Study and Topics.

## User Outcomes

1. **Serene, uncluttered Study and recall surface:**
   - Replace confusing `"Explain-Back"` jargon with plain, immediate recall copy so learners focus directly on answering in their own words.
   - Give optional file/media attachment input cohesive, editorial styling matching Scry's paper-and-ink design (or keep it tucked cleanly out of the primary recall path rather than showing a raw browser `"Choose file"` widget).
   - Keep the answer composer serene and free of `"Shift+Enter for a new line"` keyboard-hint clutter.

2. **Crafted, self-explanatory placement and queue controls:**
   - Present `"Test out what I already know"` and `"Sort the whole queue"` as intentional, well-styled interactive controls that fit Scry's calm typography and button hierarchy, with clear wording that communicates their purpose at a glance.

3. **Pure model-judged recall (zero self-grading controls):**
   - Uphold Scry's defining promise that learners recall and Scry judges and schedules automatically. Remove manual deferral actions (`"Tomorrow"` and `"In a week"`) from study and card surfaces so nothing feels like manual self-grading.
   - Keep `"Archive"` as a clear control to retire a card from active study.
   - Make `"Bridge this"` and `"Pin topic"` immediately self-explanatory in plain words (or streamline unclear actions) so every visible action communicates what it does before a learner clicks it.

4. **Smooth view transitions & calm loading states:**
   - Add smooth, purposeful view transitions when moving between **Study** and **Topics** (honoring `prefers-reduced-motion`).
   - Replace bare loading states with calm, layout-stable loading feedback grounded in Scry's palette (Light: canvas `#ECE7DB`, raised paper `#F3EFE5`, ink `#1B1A16`, cobalt `#2851BB`; Dark: canvas `#0E1115`, raised paper `#13171C`, ink `#ECE8DE`, cobalt `#8AAFFF`).

5. **Natural NATO phonetic alphabet grouping:**
   - Present the NATO phonetic alphabet starter topic as a cohesive, naturally organized set rather than splitting it across three arbitrary chunks (`Letters A–I`, `Letters J–R`, `Letters S–Z`).

6. **Elevated Settings experience:**
   - Automatically detect and preselect the learner's real browser/device IANA timezone on initial setup rather than defaulting to `ETC` or UTC, while allowing manual timezone selection at any time.
   - Organize Settings with clear visual hierarchy: keep core personal study preferences primary and place X bookmarks and Readwise neatly in a secondary optional integrations area.
   - Elevate Settings typography, spacing, surface hierarchy, and interactive controls to match the editorial polish of Study and Topics.

7. **Universal craft & platform posture:**
   - Maintain live OS `prefers-color-scheme` Light and Dark parity reacting seamlessly to system theme changes, a signature footer spelling out `"Terms of Service"`, and honest `v0` SemVer posture.

## Verification
- Independent fresh-context blind review walks through Study (verifying uncluttered recall copy, crafted placement/queue controls, absence of `"Tomorrow"`/`"In a week"` manual deferral buttons, clear Archive/Bridge/Pin actions), smooth Study ↔ Topics transitions, calm loading feedback, the cohesive NATO phonetic alphabet topic, and Settings (auto-detected browser timezone + secondary optional X bookmarks and Readwise integrations) on desktop (`1440×900`) and mobile (`390×844`) in both Light and Dark themes before shipping live to `https://scry.mistystep.io`.
