---
proof: property
check: "${MIRARI_BIN:-mirari}" gallery check && "${MIRARI_BIN:-mirari}" gallery render --check
covers: gallery scripts/capture-gallery.mjs
---
# Browse Scry's living gallery

`gallery/index.html` shows Study, the review's word comparison, the Knowledge Map and the Library as they look on a desktop (1440×900) and on a phone (390×844). It also plays two short walkthroughs captured from the real app in Chrome: opening Keyboard shortcuts and answering cards through to an almost answer and a missing word, and browsing the Knowledge Map, Library, Done and Feedback. Every capture is pinned by its SHA-256 digest, and agents can query the gallery with `mirari gallery --json`.
