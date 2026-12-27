# Scry

Say what you want to know. Scry teaches it, asks you about it, and keeps it in your head for the fewest minutes a day.

```sh
npm install && npm start
```

Open http://localhost:4747, enter any email address, and the sign-in code appears on the page. Everything stays on this machine except calls to the model provider. Making new material, and reading an answer in your own words, need a key from [OpenRouter](https://openrouter.ai) in `OPENROUTER_API_KEY`.

[Scry’s promises](intent/overview.md) describe what it does and why. Each story keeps its letter and number. For example, R13 is [remember/13](intent/remember.md), and the numbered lines under it are its acceptance criteria.

| Stories | Where to read them |
|---|---|
| D1–D7 | [Declare](intent/declare.md) |
| L1–L8 | [Learn](intent/learn.md) |
| R1–R14 | [Remember](intent/remember.md) |
| S1–S5 | [See](intent/see.md) |
| N1–N5 | [Remind](intent/remind.md) |
| C1–C5 | [Connect](intent/connect.md) |
| A1–A7 | [Account](intent/account.md) |

[Shared terms and rules](intent/foundations.md) apply across every story. The detailed rules cover [memory](intent/memory.md), [what comes next](intent/plan.md), [making material](intent/make.md), [agents and the terminal](intent/agents.md), [model choices](intent/models.md) and [what Scry counts](intent/counts.md).

[The design contract](intent/design/DESIGN.md) governs how Scry looks, moves and speaks. [AGENTS.md](AGENTS.md) covers development.

## Verification

[Scheduled walks](automations/simulacra) name the promises each visitor tries. Read the story first. The observer checks the result against the server using [the local walks](.agents/skills/verify-scry/SKILL.md). A schedule shows what we plan to check. Record evidence separately for each promise tried.

[Shared packs](automations/packs.toml) supply studio checks. [Local orders](automations) reconcile changed promises, investigate errors and replay study history after release.

MIT licensed. [Whose work it is built on](src/web/public/licenses.txt), and their terms.
