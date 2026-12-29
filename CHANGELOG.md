# Scry

## v0.19.13 · 29 December 2026

When you choose a mark another idea uses automatically, Scry gives that idea a different mark. This also works when you move an idea between topics. Undo restores both marks. A number you chose for a line stays with it when you recut the text.

## v0.19.12 · 29 December 2026

Ideas with the same initial now get distinct marks in the library. Scry keeps the marks you choose when you rename an idea.

## v0.19.11 · 27 December 2026

MCP practice replies now give `lastLessonAt` as a UTC string like `2026-01-01T12:34Z`, matching the reply text and answer times. REST and CLI JSON still use Unix milliseconds.

## v0.19.10 · 27 December 2026

When you ask for practice questions over MCP, the reply now says when you last studied the lesson. OpenAPI lists the optional `lastLessonAt` field in Unix milliseconds.

## v0.19.9 · 27 December 2026

`scry idea --practice` now lists ready questions about that idea alone and shows when you last studied its lesson. Add `--peek` to read the idea when no question is waiting.

## v0.19.8 · 27 December 2026

The terminal pilot tells you how to sign in or reconnect and confirms when you stop with Ctrl+C.

## v0.19.7 · 27 December 2026

A separate, opt-in terminal pilot compares two retries after a second miss. One includes a question about an earlier idea. Regular study stays the same.

## v0.19.6 · 27 December 2026

See the optional monthly price after a sample answer and at signup, correct a Close grade in one tap and check a delayed payment without starting another checkout. Returning browsers can revalidate unchanged files without downloading them again.

## v0.19.5 · 26 December 2026

Tapping linked text in a lesson choice now selects the answer without opening a new tab.

## v0.19.4 · 26 December 2026

Hands-free questions show readings and emphasis, and formatted choices light up as Scry reads them aloud.

## v0.19.3 · 26 December 2026

Multiple-choice answers and items to put in order now show readings, italics and other formatting before and after you answer.

## v0.19.2 · 26 December 2026

Study questions and feedback now show readings above characters and emphasized words in italics.

## v0.19.1 · 26 December 2026

When you correct a judgement offline, the old schedule stays hidden as you reconnect. Signing out warns you about unsent corrections and lessons too.

PDFs, scans and long recordings now use the same reader as photos and short clips. Long recordings can use more of your allowance. Scry checks that there is room before it starts. When two jobs need the same allowance, one waits for the other to finish.

If a provider sends a sample answer back in an error, Scry keeps it out of the log.

## v0.19.0 · 23 December 2026

Say what you want to learn. Scry teaches it, asks you about it and brings it back as you start to forget. Your account, plan, library and past answers come with you.

You can try a question, read a lesson and see how a memory fades before signing in. The first week is free. After that, studying costs $5 a month if you choose to subscribe.

The first Scry is preserved at `v0-first-scry`. Its last numbered release was v0.18.0.
