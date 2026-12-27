# Working on Scry

Read [Scry’s promises](intent/overview.md), the [relevant stories and rules](README.md), [people and checks](automations/simulacra) and [DESIGN.md](intent/design/DESIGN.md) first. They win over the code. Update the affected promises and checks in the same commit as a behaviour change.

Keep promise numbers stable. In an Intent list, put each promise under the file heading with an explicit number and a bold title. Indent its numbered acceptance criteria under it. Keep dividers out of the list. Use the exact file name without its extension and the promise number in each scheduled walk’s `verifies` list, for example `remember/13`.

## Run

```sh
npm install
npm start          # the built app at http://localhost:4747, data in ~/.local/share/scry-next
npm run dev        # live reload at http://localhost:4748
npm run check      # types, tests and build, side by side
npm run spend      # what the model key has used
```

`PORT`, `SCRY_STATE` (data folder), `SCRY_MOUNTS` (public addresses, comma separated) and `ALLOWANCE_MICROS` (model budget for a new account, in millionths of a dollar) change the defaults. The model key is `OPENROUTER_API_KEY`, in the environment or in `pass`: then `.env.pass` here, or `~/.config/scry/env.pass` for every checkout, says `OPENROUTER_API_KEY=<name of the entry>`. Neither file is ever committed. Never write a secret into a file, log or screenshot. Without a key everything already made still works.

`npm run dev` shows the app at the root. The home page is at `/home.html` there, and at the root of `npm start` while you are signed out.

On your own machine (`LOCAL=1`) sign-in codes appear on the page, payments go to a stand-in that sends real signed webhooks, each one twice, and time can be moved: set `localStorage['scry.ahead']` in milliseconds, or send `x-scry-now`.

`OPERATORS` (addresses, comma separated) names who may read what people send, at `/settings/feedback`; on your own machine it is whoever signed in first. `STRIPE_MODE=test` lets a public address use Stripe's test side.

`POSTHOG_API_KEY` and `SENTRY_DSN` turn on counting and error reports, and `RELEASE` (the full commit) names the build in both. They do nothing with `LOCAL=1`, or where the first address in `MOUNTS` is localhost. `/healthz` says what is on.

`npm run build` puts source maps in `dist/maps`. They are for us: never upload them. `server.js` carries a small table that names functions, files and lines in error reports. It is found by line, so deploy `server.js` as it is, without bundling it again; `/healthz` says `stacks: raw` if that happened.

## Shape

One Worker, one database, one registry of operations. Every surface goes through `run()` in `src/server/app.ts`.

| Folder | Owns |
|---|---|
| `src/shared` | The terms in [foundations](intent/foundations.md) as types; recall; judging that needs no model |
| `src/server/ops` | What an operation is, and the list of all of them |
| `src/server/<area>/ops.ts` | That area's operations: `learn library make lesson talk bring account` |
| `src/server/<area>/routes.ts` | Only what cannot be an operation: streams, files, webhooks |
| `src/server/<area>/kinds.ts` | That area's background jobs |
| `src/server/<area>/schema.sql` | That area's extra tables, safe to run again. `ALTER TABLE x ADD COLUMN y` is allowed: it is skipped where the column exists |
| `src/starters` | Finished topics that ship with Scry. Make one with `scripts/starter.mjs`, and draw its lessons with `scripts/lessons.mjs` |
| `src/web/public/licenses.txt` | Whose work ships inside Scry. Written by `scripts/licenses.mjs`: run it after changing `dependencies` |
| `src/web/home.html`, `src/web/home` | The public home page: plain HTML and a little script, a second page of the build that shares nothing with the app but the grains. The server fills in what is in braces (`account/front.ts`). Its pictures are made by `scripts/home.mjs` |
| `src/web/public/land.json` | Outlines of countries and US states, for ideas of kind `place`. Made by `scripts/land.mjs`. The icons are drawn by `scripts/icon.mjs` |
| `src/server/db` | Shared tables, undoable writes (`Changes`), row mapping |
| `src/server/models` | The only code that talks to a model, and the only place one is named |
| `src/server/learn` | What comes next and what an answer does. `planner.ts` decides and is pure. `read.ts` finds the few ideas that could matter today. `log.ts` works out memories, always from evidence. `schedule.ts` alone knows the model |
| `src/server/judge` | Reading an answer |
| `src/server/agents` | MCP, OpenAPI, the skill |
| `src/server/map`, `src/shared/map.ts` | Where topics sit on the map, and why they stay there |
| `src/web/<area>` | Screens. `ui` shared controls, `grains` pictures, `map` the map, `lib` data and helpers |
| `src/web/public/sw.js` | Opens the app without a connection, shows the daily question, sends an answer typed into it, takes what is shared from other apps. Written by hand; `test/account-app.test.ts` runs it |
| `src/server/telemetry.ts`, `counts.ts`, `places.ts` | Telling PostHog and Sentry; which events and what each says; naming the places in a stack |
| `bin`, `src/cli` | The `scry` command |
| `scripts/release`, `wrangler.*.jsonc` | Getting it to Cloudflare and back |

## Rules

- **An operation is the unit of work.** Add one with `op({...})` in its area's `ops.ts`. It then exists in REST, MCP, the terminal and the app. Do not write a route for something an operation can do. Write its `summary` and `detail` for an agent that has never seen Scry: when to call it, what to do with the result, what to call next. One that reads ideas must respect `waiting(ctx)` from `src/server/learn/waiting.ts`; `test/library.test.ts` tries every reading operation for leaks.
- **Changes are undoable.** Anything that alters a person's material goes through `Changes` and returns `did`.
- **Every row belongs to someone.** Every query filters by `ctx.owner`. A test proves another person gets `not_found`.
- **Models only through `src/server/models`.** Each call is metered against the person's allowance, timed out and retried once. Model output is untrusted: parse it with a schema, check it in code, never put it into a page as HTML outside the sandboxed frame.
- **Errors are for people.** Throw `Fault(code, what happened, what to do)`.
- **No migration may lose anything** an existing customer has. `db/accounts.sql` is production's, unchanged.
- **Leaving is complete.** A new table names whose its rows are in a column called `owner`, `user_id` or `learner`; then deleting an account covers it by itself. A new kind of stored file must be added to `src/server/account/leave.ts`.
- **Signing out leaves nothing.** Whatever a screen keeps in the browser has a name that begins with `scry` (caches may also begin with `grains`). `forgetHere` in `src/web/account/auth.ts` clears by that name.
- **A memory follows from its log.** Give `settle` in `learn/log.ts` the evidence; never write to `memory`, except when bringing one in from elsewhere.
- **A day starts at four.** Use `dayOf`, `dayStart`, `nextDay` and `startOf` from `shared/memory.ts`; never add 24 hours to a time.
- **Time** is Unix milliseconds in `ctx.now` (seconds in the account tables). Never call `Date.now()` where a decision about memory is made; in the app use `now()` from `lib/api`.
- **What breaks is reported.** Where an error is caught and only logged, also `report(env, e, …)`. Where it is thrown again in words for a person, pass the first one on as the `Fault`'s cause. Counted events are listed in [What Scry counts](intent/counts.md); never put anything a person wrote into one. A new page goes into `PAGES` in `telemetry.ts`.
- Interface: tokens only from `ui/tokens.css`, CSS Modules beside the component, controls from `ui`, keys through `useKeys` (numbers, Enter, Space, arrows, Escape; never letters).
- Text in the product never contains plans, notes to colleagues or placeholders.
- `fetch(…, { redirect: 'error' })` throws in a Worker before anything is sent. Use `'manual'` and check `ok`.
- Small modules with narrow interfaces. Comments say why. Delete what nothing uses.

## Prove it

- `test/world.ts` starts the real server with an empty database and stand-in models in about a second. Test behaviour through operations, not internals. Move time with `w.clock()`.
- `node test/mine.mjs <name>` builds the source as it is now and runs a copy that is yours alone, with one of every kind of question, idea and lesson in it (`test/everything.ts`) and stand-in models. Run it again to rebuild. `--real --allow 0.5` uses real models and refuses to spend more than that. `--stop` when done.
- `test/eyes.mjs` opens the running app in a real browser, signed in, at phone or desktop size, light or dark. Add `--safari` (`safari: true`) for the engine iPhones use; anything new to do with sound, touch, WebGL or recent CSS needs that look too. **Look at what you made.** Type-checking is not seeing. Keep pictures outside the repository.
- Real model calls cost money. Use the stand-ins while building, then prove the real thing once.
- A test browser that shows notifications needs a D-Bus of its own, or they appear on the desktop of whoever is working here.
- After changing how answers are judged, run `node scripts/judge-eval.mjs` with the key (two cents, half a minute; `--wrong` lists the mistakes). Keep false passes at or under 2% and false misses at or under 4%. Add every misjudged answer you meet to `test/judge/cases.json`.
- After a change to memory or the plan, follow more made-up people: `SCRY_LIVES=4000 npx vitest run test/learn.log.test.ts test/learn.read.test.ts` (about 40 seconds).
- `.agents/skills/verify-scry` plays whole journeys through the app and checks each on the server.
- Done means `npm run check` passes, you have used the thing the way a person would, and you say plainly what does not work.

## Release

Scry stays **v0.x.y** until Phaedrus graduates it. Set `version` in package.json and add a matching entry to CHANGELOG.md. Use `v` plus that exact version for the release and its tag. Leave `v0-first-scry` on the last commit of the first Scry. Build IDs are still commit hashes.

Two places: `preview` (only for whoever has its word, `GATE`; writes only to `ONLY_TO`; Stripe's test side or none) and `production`. They share nothing. `wrangler.<place>.jsonc` says what each has; what a variable means is in `src/server/env.ts`. Never call `wrangler deploy` yourself.

```sh
node scripts/release/setup.mjs preview                    # once: database, bucket, queues
node scripts/release/deploy.mjs preview --secrets NAME,…  # build, check, add missing tables, deploy, wait for it
node scripts/release/smoke.mjs <address>                  # use it as a person does, through a real inbox
node scripts/release/rollback.mjs <place>                 # what people had before. The database stays
node scripts/release/swap.mjs                             # the one time production goes from the first version to this
```

- The server must stay under 10 MB squeezed and start within a second; `deploy.mjs` checks the first. A request or job has 128 MB, shared with whatever else its worker is doing. `INSPECT=9229 node test/staged.mjs` shows it.
- A deploy adds tables and columns before the new code runs, so the old code must be able to live with them, and going back must work without taking them away. Never rename or drop one in the same release that stops using it.
- `test/staged.mjs` runs the very build that goes out, under production's rules, on your machine. `smoke.mjs` runs against it.
- `test/handover.mjs` runs the first version, signs people in, hands over and back, and checks they are still themselves. Run it when sign-in, the takeover or the account tables change.
- One Stripe account serves several products. An event that is not about our price is answered and ignored (`ours` in `account/stripe.ts`).

## Instructions for tools

`AGENTS.md` is the only instruction file. Do not add `CLAUDE.md`. Commit messages say what changed for a person. Pull requests carry a `Story:` line with IDs from [the story index](README.md).
