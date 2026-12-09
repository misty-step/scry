---
surface: cli:scry-cli
covers: [internal/cli, internal/web, cmd/scry-cli, skills/scry, scripts/verify-cli.sh]
checks:
  - test: go test ./internal/cli ./internal/web -run "Test.*(AX1|AX2|AX3|AX4|AX5|AgentBatch)"
---
# Provide complete agent and terminal parity

## Journey

Discover capabilities without a session and drive each learner story end to end using the terminal and a disposable account.

## Contracts

Public GET and HEAD serve `/llms.txt` and OpenAPI 3.1 discovery. One `scry-cli` drives every learner journey through documented REST and supported provider handoffs, except the browser-only exemptions listed once in [AX-1] ("Not through the API"). The draft [PARITY-1] proposes narrowing that list. Until the owner rules on it, [AX-1]'s list governs. A story matrix exercises account lifecycle, billing, library, creation, imports and exports, Study and tutor, reminders, feedback and settings. For device- or provider-owned input, the CLI initiates a supported handoff and reports its completion without taking passwords, card numbers or device permission decisions. Browser-only visual and accessibility acceptance remains measurable against DESIGN.md.

Learner bearer tokens authorize only the owner’s Library and Study operations. Account and payment workflows use separately scoped authentication and provider-hosted entry. The CLI supports noninteractive JSON, actionable errors, documented exit codes and token-safe transport. Its MCP surface uses the same APIs. Stable `scry#<id>` references and the built-in skill teach reliable handoff. New cards from the API enter Library directly and the legacy suggestions route retains that behavior.
