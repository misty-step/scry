---
surface: https://scry.mistystep.io/study
covers: [internal/web, internal/exact, internal/ai, internal/app, internal/store]
checks:
  - test: go test -p 2 -count=1 ./internal/web -run 'TestUX_F3_|TestUX_F7_|TestUX_F8_|TestStudyCraft_Review|TestSlice75_Web_PostAnswerCue|TestWalkthrough_WhyAfterReveal' && go test -p 2 -count=1 ./internal/exact
---
# Review exact and almost answers

## Journey

Submit an exact text with a missing word and inspect the comparison. Answer a conceptual card partially, open Why, then reveal a different card and open Why again.

## Contracts

After I answer, the review tells me plainly how close I was. When an exact text is missing a word, that word stands out in the word comparison as a pill I can read easily in light and in dark (WCAG AA). When I am almost right, the canonical answer is shown inline, so I don't have to follow a link to see it. The full comparison is set at the same size as the main comparison, never louder.

The Quiet Focus card shows my response once under **YOUR THINKING**, beside **CORE IDEA** and a signal pip on desktop. On my phone the sections stack. The breadcrumb and semantic verdict sit above the prompt, with the original grading reason and accessible grade still available. The solid **Next card** action leads the action bar beside **Why?** and **Break into smaller steps** when the card qualifies.

After Reveal or a blank submission on a conceptual card, Why teaches the core concept and why the expected answer works. With a submitted answer, Why explains the demonstrated understanding or conceptual gap from the recorded grade.
