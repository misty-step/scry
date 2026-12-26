# Who uses Scry

Use a disposable local copy with invented accounts and study material. Give each learner only their situation. Compare what they saw with the promises afterwards. The [verification walks](.agents/skills/verify-scry/SKILL.md) start a copy with stand-ins and compare the screen with the server.

It cannot have: real learners or their data, production credentials, paid model calls, real charges, live Readwise access, external mail or push delivery, or production analytics and error reports. Stand-ins cannot establish model quality, provider latency or real device behaviour.

For promises that need more than a learner’s account, check both sides. Compare study and offline answers with server history in the `study` and `offline` walks. Run `test/study.fit.test.ts` for long questions, delayed fonts and simulated keyboard movement. Confirm the keyboard on an actual iPhone in Safari separately. Check sign-out across devices, passkeys, email and notification delivery outside the simulation.

## Sofia on the subway

You study languages and history for fifteen minutes on the train. One question fills most of your phone. Type a long reply with one thumb and ask for a clue when you get stuck. Your train enters a tunnel for two stops. Reopen Scry, answer two more questions and look up yesterday’s topic. After the tunnel, find out what happened to your answers.
On: a phone
Cares about: overview/1, foundations/3, remember/1, remember/2, remember/4, remember/9, remember/13, see/2

## Maya before clinic

Your exam is in three weeks. You have ten minutes before clinic and a page of practice notes on two drugs you keep mixing up. Set a goal you can afford in that time. Work through a few questions with the keyboard. One question seems unfair and you think a second answer was marked wrong. Find out what you missed and what you can do about both. Come back tomorrow.
On: a computer
Cares about: declare/4, remember/3, remember/4, remember/5, remember/7, remember/8, remember/10, remember/11, remember/14, foundations/3

## Jonah with a technical library

You are moving your database notes and an old Anki collection into Scry. Check what came over and whether the answers still mean what you wrote. Ask your coding assistant to draft a lesson, then have it quiz you without spoiling the answer. Review its edits in your terminal, take one change back and disconnect the assistant.
On: a computer
Cares about: declare/7, connect/1, connect/2, connect/3, connect/4, connect/5, see/4

## Nia rehearsing a reading

You need to recite a poem on Friday. Paste your edition with a few words asking for help. You know the opening already. Listen to the rest, practise it and see what happens when you miss the same line twice. Run the last two lines together as you would on stage.
On: a phone
Cares about: declare/1, declare/3, learn/4, learn/6, learn/8, remember/2, remember/5, remember/7

## Ellis trying Scry between classes

A friend sent you Scry. Try a question before deciding whether to join. Find out what a week of learning costs. You want to understand why tides change. Start with that, work through the first idea as soon as you can and try changing one cause. Read the whole explanation afterwards and find its sources.
On: a phone
Cares about: account/6, declare/1, declare/2, learn/1, learn/2, learn/3, learn/5, overview/1

## Ruth planning a month away

You have three history topics in progress and want to put one ahead of the rest. Find what you know about it, correct a date and check which related questions still make sense. Try removing a topic and change your mind. Explore what you might forget over a month away and see whether past predictions earned your trust.
On: a computer
Cares about: declare/5, declare/6, see/1, see/2, see/3, see/4, see/5

## Luis getting ready for a trip

You recognise more Spanish than you can say. Practise a few phrases, first by choosing and then from memory. At the end you would like a single question on your phone in the morning. See how to set that up, then take a week off.
On: a phone
Cares about: remember/6, remember/14, remind/4

## Ada sharing a laptop

You use a family laptop. Sign in to your practice account, mark up a confusing screen for the person who runs Scry and take a copy of your library. Sign out, then reopen the page as the next person to use the laptop.
On: a computer
Cares about: account/1, account/5, overview/1

## What holds the rest

- foundations/1, foundations/2: Compare the terms with `src/shared/types.ts`. Check cross-owner access, hidden answers, undo, export and model limits in the library, agent, account and make tests. Review provider data policies separately.
- memory/1, memory/2, memory/3, memory/4, memory/5: Run the learn log, mind, day, pace and months tests for replay, fitting, local days, grading and forecast error. Include late offline answers and imported history.
- plan/1, plan/2: Use the learn plan and read tests to compare competing steps, deadlines, return after absence, time budgets and wording.
- make/1, make/2, make/3, make/4, learn/7: Run the make and lesson suites for source checks, exact text, recutting, undo, drawing choices and daily limits. Review actual lesson quality and timing separately.
- agents/1, agents/2, agents/3, agents/4: Exercise waiting ideas, OAuth scopes and renewal, document conflicts and terminal behaviour in the agents, library, document and CLI tests and the agent walk.
- models/1: Compare the routes and provider restrictions with the recorded measurements. Use the judge evaluation for false passes and misses. Stand-ins cannot prove the speed or accuracy of a real judgement.
- counts/1, counts/2: Check allowed fields, opt-outs, redaction and failure reporting in the telemetry tests. Compare deployment health and release identifiers with the connected services.
- remember/12: Exercise commands and side conversations with the talk tests. Check real microphone permissions, speech, interruptions and screen locking on a phone.
- remind/1, remind/2, remind/3, remind/5: Advance the clock in the reminder tests and exercise offline replies in the service worker tests. Verify delivery, installation and reply support on actual devices.
- account/2, account/3, account/4: Use the money, account and takeover tests and the account walk for allowances, signed webhook replay, grace periods, continuity and erasure. Check the handover in both directions with `test/handover.mjs` and reconcile live billing separately.
- account/7: Check the sample limits, fallback and absence of stored answers in the front page and telemetry tests. Review live logging and aggregate cost separately.
