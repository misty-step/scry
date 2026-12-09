---
surface: https://scry.mistystep.io/study
covers: [internal/web, internal/app, internal/store, cmd/scry, scripts/walkthrough-smoke.cjs]
checks:
  - test: go test -p 2 -count=1 ./internal/web -run 'TestStory_STUDY1_|TestStory_STUDYFAST_|TestUX_F2_|TestUX_F6_|TestD11_KeyboardShortcuts|TestStudyCraft_CheckingIndicator|TestWalkthrough_Prefetch' && SCRY_BROWSER_SMOKE=1 go test -p 2 -count=1 ./internal/web -run TestWalkthroughBrowserSmoke
---
# Study the current card in focus

## Journey

Open Study on desktop and phone, inspect the keyboard shortcuts, submit an answer and advance to the next card.

## Contracts

When I study, I see one card and nothing else: no earlier questions, no peek at what comes next, and no empty left column. The card sits in one centered column, and when my answer is judged the prompt stays exactly where it was, moving 0 px on either axis, so my eyes never have to find it again ([STUDY-1]). On a phone the waiting card starts right under the navigation, with nothing to scroll past before I can answer.

The answer and review show a quiet Keyboard shortcuts control. It opens a list of the current keys, closes with Escape or a click outside, and leaves room around the card. The answer composer is text and keyboard focused. The same 16 px Quiet Focus dot grid stays behind the question and its review in light and dark. A SESSION gauge shows one tick per card and a signal-blue current needle. Screen readers hear the current and total card counts. During grading or saving, the disabled control and a quiet status label show that work is underway. A subtle ripple passes through the dots without moving the controls, and stays still with reduced motion.

**Thinking, not a spinner [STUDYFAST-1].** While the model judges an answer or the tutor thinks, the status line under the input shows a small pixelated, ordered-dither waveform and a live elapsed counter, for example `Thinking 0s`, then `1s` and `2s`, in tabular figures so the line never jitters. It replaces the static "Thinking…" text and the three dots. It appears only after 400 ms, so a fast reply shows no flash. It takes no layout space of its own, and screen readers hear the word once rather than every tick. Under reduced motion the waveform holds still while the seconds keep counting.

Two or three upcoming eligible cards can be prepared in the background without revealing them or changing their schedules. Next card shows a prepared card immediately while the server confirms the queue position. The server still owns admission, order and completion.

**Instant study [STUDYFAST-2].** While a card waits or its review is open, Scry prefetches the next due card's rendered markup and warms the diagram engine. Next card or Snooze then paints the next card in under 50 ms of DOM time, with no round-trip. Snooze is optimistic. On press, the card leaves at once, the prepared next card arrives and a quiet "Snoozed" toast confirms it, while the snooze request runs in the background. If the server places a different card, Scry swaps to the server's card. Only if the request actually fails does Scry roll back to the snoozed card, with any typed answer intact, and show one error line: "Couldn't snooze that just now." Without a prepared card, the card still leaves at once and the server's next card replaces the waiting state. Scry never shows a card the server has not admitted for longer than the request takes.
