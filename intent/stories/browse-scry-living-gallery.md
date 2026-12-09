---
surface: cli:mirari
covers: [mirari.yaml, intent, internal/web]
checks:
  - test: mirari view --html > /dev/null
---
# Browse Scry's living gallery

I can browse Scry’s Intent and open the walkthroughs attached to its Proof.

## Journey

1. Run `mirari view --html` and open the rendered view. Find Study and review, Topics, and a concept's page.
2. Follow their Proof to see the real app at 1440×900 and 390×844. Watch a learner open Keyboard shortcuts and submit an almost-correct exact text with a missing word, then explore Topics, a concept's one-hop neighborhood, Done and Feedback.

## Contracts

Evoke hosts walkthroughs on R2. Each Proof identifies its video by URL and SHA-256 digest. Agents can inspect the same units and their Proof with `mirari view --json`.
