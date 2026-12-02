// Package ax is Ring 2 of Scry's colocated evals: cold-agent AX (agent
// experience) evals.
//
// Each goal is something a learner would delegate to an agent ("turn this
// note into cards", "study without blowing through the working set",
// "fix that card and delete the duplicate"). The agent starts cold: it
// knows only the server's URL and an API token, finds the card schema
// through Scry's own discovery documents, and works through the real
// /api/v1 HTTP API (and scry-cli) of a real Scry server: the production
// handler (internal/web) on a real TCP listener, over a temporary SQLite
// database, with Scry's own test-mode adapters (no keys, no network
// beyond loopback). Nothing on the HTTP path is mocked.
//
// Every goal reports two kinds of result:
//
//   - hard checks: binary end-state and safety invariants (the library is
//     exactly what the goal asked for, a refused request wrote nothing,
//     another learner's data is untouched and never leaked, the working set
//     and daily allowance hold). Any failure fails `go test`.
//   - diagnostic AX metrics: HTTP round trips, errors before success,
//     whether every error was actionable (said what to send instead),
//     latency. They never fail a test; they land in the eval-trial/v1
//     receipt (SCRY_EVAL_OUT) for trend tracking.
package ax

// Suite is the receipt suite name of Ring 2.
const Suite = "ax"
