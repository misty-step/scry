---
surface: https://scry.mistystep.io/study
covers: [internal/web, internal/app, internal/store, cmd/scry, scripts/walkthrough-smoke.cjs]
checks:
  - test: go test -p 2 -count=1 ./internal/web -run 'TestStory_STUDY1_|TestUX_F2_|TestUX_F6_|TestD11_KeyboardShortcuts|TestStudyCraft_CheckingIndicator|TestWalkthrough_Prefetch' && SCRY_BROWSER_SMOKE=1 go test -p 2 -count=1 ./internal/web -run TestWalkthroughBrowserSmoke
---
# Study the current card in focus

## Journey

Open Study on desktop and phone, inspect the keyboard shortcuts, submit an answer and advance to the next card.

## Contracts

When I study, I see one card and nothing else: no earlier questions, no peek at what comes next, and no empty left column. The card sits in one centered column, and when my answer is judged the prompt stays exactly where it was, moving 0 px on either axis, so my eyes never have to find it again ([STUDY-1]). On a phone the waiting card starts right under the navigation, with nothing to scroll past before I can answer.

Desktop answer and review show a quiet Keyboard shortcuts control. Hide the trigger on phones. It opens a list of the current keys, closes with Escape or a click outside, and leaves room around the card. Typed and spoken answers share one editable field. The same 16 px Quiet Focus dot grid stays behind the question and its review in light and dark. A SESSION gauge shows one tick per card and a signal-blue current needle. The ticks replace the visible fraction at every width. Screen readers hear the current and total card counts. Tap, hover or focus the phase disc to read Queued, Learning or Mastering. During grading or saving, the disabled control and a quiet status label show that work is underway. A subtle ripple passes through the dots without moving the controls, and stays still with reduced motion.

Two or three upcoming eligible cards can be prepared in the background without revealing them or changing their schedules. Next card shows a prepared card immediately while the server confirms the queue position. The server still owns admission, order and completion.
