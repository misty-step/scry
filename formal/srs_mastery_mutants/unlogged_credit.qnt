// -*- mode: Bluespec; -*-
/**
 * Negative-control mutant: implicit credit applied without being recorded.
 *
 * propagate updates a proven card's stability but the review event does not carry the credit, so replaying the review log (review_replay.go) rebuilds a different schedule.
 * Expected: KILLED. `quint run` / `quint verify` on inv_all must return a counterexample
 * (formal/check.sh fails if it does not). Killed by: inv_replay_determinism.
 */
module unlogged_credit {
  import srs_mastery_core(MUTANT = "unlogged_credit").* from "../srs_mastery"
}
