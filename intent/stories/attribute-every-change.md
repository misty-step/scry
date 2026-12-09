---
# status: draft (owner grilling required before merge, MIS-1215). Source: scry-ultimate-vision-audit-2026-12-09.
# Mirari front matter allows only surface, surface_kind, covers and checks, so draft status lives in this comment and the Status line below.
surface: https://scry.mistystep.io/api/v1
covers: [internal/web/api.go, internal/web/discovery.go, internal/cli, internal/store, intent/constraints/agent-operates-every-journey.md, skills/scry/SKILL.md]
checks:
  - test: go test -count=1 ./internal/web -run 'TestStory_ATTRIB|TestStory_AX7|TestParity_EveryBrowserActionHasAnAPIRoute'
---
# Agents curate and learn alongside me [ATTRIB-1] [AX-7] [PARITY-1]

Status: DRAFT from the 2026-12-09 vision audit. It needs owner grilling before merge.

Source: North Star, "Your agents … are a primary interface to Scry, equal to the app" and "Attribution. Every change records who made it."

## Journey

My agents add cards from our conversations, link concepts, retire weak probes and run a Learn stage with me in chat. On any card I can see who last changed it, me in the browser or a token by name. Three things stay with me alone: signing in, money and making or revoking tokens.

## Contracts

- **[ATTRIB-1] Attribution.** Every mutation records its actor (the learner, or the API token by name) and time. A card's page and `GET /api/v1/items/{id}` show who created it and who last changed it.
- **[AX-7] The Learn stage through the API.** REST, `scry-cli` and MCP can start a card's Learn stage, read its one current question, reply, choose I don't know or Just tell me, run the devil's-advocate check and hand off to recall. The same rules apply: model judging, one question at a time, no reference before a reply, and no FSRS change. Mastery (level and state) is readable per card and per concept.
- **[PARITY-1] One exemption list.** A parity test walks every browser action and fails when a library, study or learn action has no API route, except the explicit exemptions: sign-up and sign-in, billing, tokens, and appearance. The constraint `agent-operates-every-journey` and [AX-1]'s "Not through the API" list are reconciled to that same list. `skills/scry/SKILL.md` names the hosted `/mcp` endpoint.
