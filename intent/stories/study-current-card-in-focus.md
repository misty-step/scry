---
proof: property
check: go test -count=1 ./internal/web -run 'TestStory_STUDY1_|TestUX_F2_|TestUX_F6_|TestD11_KeyboardShortcuts|TestStudyCraft_CheckingIndicator' && make build >/dev/null && DISPLAY=${DISPLAY:-:0} RECORD=0 node scripts/verify-ux-review.mjs bin/scry "$(mktemp -d)" desktop-light,phone-light
covers: internal/web internal/app cmd/scry scripts/verify-ux-review.mjs
---
# Study the current card in focus

When I study, I see one card and nothing else: no earlier questions, no peek at what comes next, and no empty left column. The card sits in one centered column, and when my answer is judged the prompt stays exactly where it was, moving 0 px sideways, so my eyes never have to find it again ([STUDY-1]). On a phone the waiting card starts right under the navigation, with nothing to scroll past before I can answer.

The answer and review show a quiet Keyboard shortcuts control. It opens a list of the current keys, closes with Escape or a click outside, and leaves room around the card. During a slow check, the disabled Check button and a small indicator show that grading is underway.
