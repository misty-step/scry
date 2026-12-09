// -*- mode: Bluespec; -*-
/**
 * Negative-control mutant: missing stability / interval upper-bound clamp.
 *
 * Recall growth is no longer clamped to 3650 days and intervalDays drops its 3650-day cap, so repeated recalls push stability and the next due date past every documented bound (unbounded due date).
 * Expected: KILLED. `quint run` / `quint verify` on inv_all must return a counterexample
 * (formal/check.sh fails if it does not). Killed by: inv_no_stuck_cards (EnsuresNext lookahead) and inv_bounded.
 */
module no_upper_clamp {
  import srs_mastery_core(MUTANT = "no_upper_clamp").* from "../srs_mastery"
}
