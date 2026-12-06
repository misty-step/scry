---
surface: https://scry.mistystep.io/llms.txt
covers: [internal/app/agent_study.go, internal/app/study.go, internal/store/agent_study.go, internal/store/store.go, internal/store/study.go, internal/store/users.go, internal/store/working_set.go, internal/web/api.go, internal/web/api_agent_study.go, internal/web/api_agent_study_test.go, internal/web/api_agent_study_benchmark_test.go, internal/web/discovery.go, internal/web/discovery_agent_study.go, internal/web/voice_card.go, internal/web/voice_card_test.go, internal/web/voice_prefetch.go, skills/scry/SKILL.md]
checks:
  - test: go test -count=1 -v ./internal/web -run 'TestAgentBatch_|TestAX1_API_AuthAndPlanGateEveryRoute'
---
# Study in batches with an agent [AGENT-BATCH]

## Journey

Fetch due cards with a learner token, submit ordered reviews and read the returned lookahead. Retry a submission with its original key and inspect the saved schedule.

## Contracts

When I study by voice with an agent such as Muse, it can start with ten due cards and ask the next buffered question while grading or saving the last answer. The active-plan bearer API gives it a private, optionally idea-scoped due page with the questions, canonical answers, source and concept metadata, current FSRS states, eligible count and server timing. It uses one due query and stays under 50 ms p95 on the 600-card SQLite HTTP fixture. The agent keeps each answer private until I have tried to recall it.

An agent records ordered model-graded attempts in one durable transaction using the same FSRS rules as interactive study. It includes a one-line model reason when available. Scry verifies exact cards word for word. A rejected review rolls back the batch. Per-attempt retry keys prevent duplicate scheduling and retrieve the original review and schedule when reused with the same submission. A single or batch review can return the next eligible due cards in the same response. The existing session API also offers explicit prefetch, and clients find the workflow in the public API guide, OpenAPI and Scry Agent Skill.

Voice agents can explicitly start with five cards, speak the concise plain-text prompts, and refill asynchronously using the cursor or queued card IDs. The batch review envelope can save grades and return voice-ready lookahead in the same response, skipping the reviewed and still-buffered cards.
