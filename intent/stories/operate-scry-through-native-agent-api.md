---
surface: https://scry.mistystep.io/api/v1/agent/capabilities
covers: [internal/web/api_agent.go, internal/web/mcp.go, internal/web/api_agent_test.go, internal/app/tutor.go]
checks:
  - test: go test -count=1 ./internal/web -run '^TestAX6_'
---
# Operate Scry through the native agent API [AX-6]

## Journey

Give an agent a personal API token from Settings and connect it to `/mcp`, or discover the REST routes at `GET /api/v1/agent/capabilities`. Find a card, edit it, answer the waiting card and ask for help with what it teaches.

## Contracts

Both transports accept a personal bearer token or a valid learner session. Session POST, PATCH and DELETE requests require the `X-CSRF-Token` header. Missing, invalid and revoked credentials receive a JSON 401. Authentication, schema discovery and stats work in any plan state. Library and study operations require an active plan. All reads and writes are scoped to the authenticated learner. Another learner’s card ID receives 404.

The authenticated capabilities document contains OpenAPI 3.1 paths and the tool manifest. Both transports share the library and interactive study handlers.

| MCP tool | REST method and path under `/api/v1/agent` |
| --- | --- |
| `list_decks` | `GET /decks`, the library’s idea outline |
| `list_cards`, `search_cards` | `GET /cards`, with `q`, `idea`, `limit` and `offset` |
| `get_due_cards` | `GET /study/due`, with optional `idea` scope |
| `create_card` | `POST /cards`, with `question`, `answer` and `idea` |
| `update_card` | `PATCH /cards/{id}` |
| `snooze_card` | `POST /cards/{id}/snooze` |
| `delete_card` | `DELETE /cards/{id}` |
| `submit_review` | `POST /study/review`, with `item_id` and `answer` |
| `ask_tutor` | `POST /tutor`, with `card_id` and `answer` |
| `get_stats` | `GET /stats`, with optional `idea` scope |

Study follows the interactive queue and spoiler rules. A review returns a structured verdict, learner-facing reason and scheduling data. Retrying a scored answer returns its saved review. The tutor accepts an empty answer. It uses the current card’s exact question and expected answer with this submission as context, and returns an explanation, worked-example steps and eligible references. The tutor leaves the study session and card schedule intact.

Native MCP uses stateless Streamable HTTP over `POST /mcp`, with JSON-RPC 2.0 responses. Use `initialize`, then send `notifications/initialized`, call `tools/list` and invoke `tools/call`. Notifications return HTTP 202 without a body. The server negotiates revision `2025-11-25` or compatible revisions and supports `ping`. Schema violations receive a JSON-RPC invalid-params error. Application refusals are tool results with `isError` and structured HTTP status and details. Successful tool results include the REST result in `structuredContent` and JSON text. A supplied browser Origin must match the service’s origin.
