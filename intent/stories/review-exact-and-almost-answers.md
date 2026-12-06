---
proof: property
check: go test -p 2 -count=1 ./internal/web -run 'TestUX_F3_|TestUX_F7_|TestUX_F8_|TestStudyCraft_Review|TestSlice75_Web_PostAnswerCue|TestWalkthrough_WhyAfterReveal' && go test -p 2 -count=1 ./internal/exact
covers: internal/web internal/exact internal/ai internal/app internal/store
---
# Review exact and almost answers

After I answer, the review tells me plainly how close I was. When an exact text is missing a word, that word stands out in the word comparison as a pill I can read easily in light and in dark (WCAG AA). When I am almost right, the canonical answer is shown inline, so I don't have to follow a link to see it. The full comparison is set at the same size as the main comparison, never louder.

A short submission beside a multiline correct answer sits in a compact labelled strip. Comparable answers can share the desktop row. At 1440×900 the prompt, verdict, comparison, schedule and review actions fit together, including the single Build bridge cards action when the card qualifies.

After Reveal or a blank submission on a conceptual card, Why teaches the core concept and why the expected answer works. With a submitted answer, Why explains the demonstrated understanding or conceptual gap from the recorded grade.
