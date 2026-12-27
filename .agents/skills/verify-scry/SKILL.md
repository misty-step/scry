---
name: verify-scry
description: Prove that Scry works by using it the way a person does, in a real browser, over MCP and from the terminal, with a picture of every step. Use after any change to the app, the server, the command line or the agent surface, before calling it done, and when something in Scry "does not work".
---

# Verify Scry

Scry is a web app with a server behind it, an MCP endpoint, a REST API and the `scry` command. All of them call the same operations. This skill starts a private copy of the source as it is now, uses it, checks on the server what the screen claims, and keeps the pictures.

`node .agents/skills/verify-scry/walk.mjs` does all of that in about four minutes. Name the journeys that matter to go faster: `walk.mjs study library`. Use the [story index](../../../README.md) and [scheduled walks](../../../automations/simulacra) to match journeys to promises.

For R13 and agent answer hiding, run `node .agents/skills/verify-scry/walk.mjs offline agent` on the fresh copy before adding topics. The offline walk opens the first topic to change its study settings. A failed import can take that spot. The agent walk needs at least three due recall questions with answers longer than twelve characters.

## Scheduled walks

Use a disposable local copy with invented accounts and study material. Give each learner only their situation. Compare what they saw with the promises afterwards. The [verification walks](walk.mjs) start a copy with stand-ins and compare the screen with the server.

Keep out real learners or their data, production credentials, paid model calls, real charges, live Readwise access, external mail or push delivery, or production analytics and error reports. Stand-ins cannot establish model quality, provider latency or real device behaviour.

For promises that need more than a learner’s account, check both sides. Compare study and offline answers with server history in the `study` and `offline` walks. Run `test/study.fit.test.ts` for long questions, delayed fonts and simulated keyboard movement. Confirm the keyboard on an actual iPhone in Safari separately. Check sign-out across devices, passkeys, email and notification delivery outside the simulation.

## Launch

```sh
npm install                                   # once
node test/mine.mjs check                      # builds, starts, prints the address. About 10 s
```

The copy is called `check`: its own port, its own data in `~/.cache/tmp/scry-mine/check`, stand-in models that cost nothing. Printing the address means it is ready: tables made, `learner@example.test` signed up with one of every kind of idea and question. Run the same line again after a change. `--fresh` empties it first.

`walk.mjs` without `--url` does this by itself with a copy called `walk`.

With real models: `node test/mine.mjs check --real --allow 0.5` never spends more than 50 cents. AGENTS.md says where the key comes from; never print it. `npm start` is the copy a person keeps their own things in. Do not drive that one.

## Doctor

```sh
node .agents/skills/verify-scry/walk.mjs doctor --url <address>
```

Read-only. It asks whether the app answers, whether the operations are listed, and whether this is local mode, where sign-in codes can be read. If it fails, read `~/.cache/tmp/scry-mine/<name>/log`. A build that fails names the file. A port that is taken belongs to someone else: use another name.

## Drive

```sh
node .agents/skills/verify-scry/walk.mjs study --url <address>            # a phone, 390 by 844
node .agents/skills/verify-scry/walk.mjs study --url <address> --desk     # 1440 by 900
node .agents/skills/verify-scry/walk.mjs --small --dark --safari          # 375 by 667, dark, the engine iPhones use
```

Each step prints `ok` or `FAILED` with what was wrong, and the walk ends with 0 only if all of them are `ok`.

For anything the journeys do not cover, drive it yourself with the same helper. It signs in, and collects every error the page or the network reports:

```js
import { open } from './test/eyes.mjs';
const { page, problems, close } = await open({ base: 'http://localhost:4868/', phone: true });
await page.goto('http://localhost:4868/library');
await page.getByRole('button', { name: 'More' }).tap();
```

Handles that stay: names of buttons and links; `main[data-phase]` on the study screen (`guess`, `lesson`, `ask`, `judging`, `told`, `end`); `data-ink` for a topic's colour; the paths in `src/web/App.tsx`. Any operation can be called as the signed-in person with `POST /api/v2/<name>`; `GET /api/v2` lists them. Time moves with the header `x-scry-now`, or `localStorage['scry.ahead']` in milliseconds.

One picture of one page: `SCRY_URL=<address> node test/eyes.mjs /library --phone --dark --out ~/.cache/tmp/x.png`.

## Evidence

Pictures go to `~/.cache/tmp/verify-scry/<time>/<journey>-<step>.png`, outside the repository, or to `--out`. **Open them.** A step can pass and still look wrong.

What counts:

- The way a person would do it: tapping, typing, speaking. Not a call to an operation in place of the button.
- The action and what came of it, with the server asked separately (`history`, `topic`, `me`), because the screen can be ahead of it.
- A phone first. The question, the answer, the feedback and Next fit one screen of 375 by 667.
- Models, push services, Stripe and Readwise are stand-ins here. Say so, and prove a change to one of them once against the real thing.

For a pull request, attach the few pictures that show the change (`gh pr comment --body-file proof.md --attach …`) with the command and the revision. Never a picture of someone's own library.

Production is verified with the agent's own account, whose address and password are kept by whoever runs Scry, as `SCRY_QA_*`. It is an ordinary customer; Scry has no other roles for it to prove. If the entries are missing, report that as blocked. Never ask the owner for a password.

## Cleanup

```sh
node test/mine.mjs check --stop
node test/mine.mjs walk --stop
```

These stop exactly the process that name started. Data stays in `~/.cache/tmp/scry-mine`, pictures in `~/.cache/tmp/verify-scry`. Never stop a process by its name: other people's copies are called the same.

## Helpers

| | |
|---|---|
| `walk.mjs [doctor \| journey …]` | everything above. `--url --desk --small --dark --safari --out` |
| `journeys/<name>.mjs` | one journey: `name`, `what`, `walk({ page, step, press, api, … })`. A new file is found by itself |
| `test/mine.mjs <name>` | a private copy. `--real --allow --fresh --stop` |
| `test/eyes.mjs <path>` | one page, one picture. `--phone --desk --small --dark --safari --email --out` |
| `test/everything.ts` | what the learner's library holds |
