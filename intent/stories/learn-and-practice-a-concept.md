---
proof: property
check: go test -p 2 -count=1 ./internal/references ./internal/web -run '^TestConceptStudio(References|RoundTrip|Private|Uses)' && SCRY_BROWSER_SMOKE=1 go test -p 2 -count=1 -v ./internal/web -run '^TestConceptStudioBrowserSmoke$'
covers: DESIGN.md cmd/scry internal/ai internal/app internal/references internal/store internal/studio internal/web scripts/studio-smoke.cjs
---
# Learn and practice a concept [STUDIO-1]

After an answer or Reveal I can follow **Learn this concept →** to a private Concept Learning Studio. I can also open it from Library's Concepts view. The Studio gives me the core intuition, why it works and a concrete example in short sections. A local diagram lets me explore by mouse, touch or keyboard. Curated illustrations can accompany it without shifting the layout. Three to five discovered references open in a separate tab and are cached for later visits.

**← Back to review** returns me to the same review and queue position, without grading or advancing again. **Practice cards for this concept** opens concept-scoped recall, leaving the original session available. Scored recall keeps the ordinary scheduling rules, and optional practice leaves the schedule alone. Conceptual cards never show word diffs or manual rating controls. The loop retains Scry's dot grid and fits 1440×900 and 390×844 without horizontal scrolling or browser errors.
