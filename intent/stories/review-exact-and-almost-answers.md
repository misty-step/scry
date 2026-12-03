---
proof: property
check: go test -count=1 ./internal/web -run 'TestUX_F3_|TestUX_F7_|TestUX_F8_' && go test -count=1 ./internal/exact
covers: internal/web internal/exact internal/ai
---
# Review exact and almost answers

After I answer, the review tells me plainly how close I was. When an exact text is missing a word, that word stands out in the word comparison as a pill I can read easily in light and in dark (WCAG AA). When I am almost right, the canonical answer is shown inline, so I don't have to follow a link to see it. The full comparison is set at the same size as the main comparison, never louder.
