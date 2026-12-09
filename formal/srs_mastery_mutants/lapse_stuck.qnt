// -*- mode: Bluespec; -*-
/**
 * Negative-control mutant: lapse leaves the card in an invalid, stuck state.
 *
 * A missed review drops the lower stability clamp and the one-day minimum interval, so a lapse can leave stability below 0.1 day and due == last review: NextChecked's precondition (ValidateState) then refuses every verdict.
 * Expected: KILLED. `quint run` / `quint verify` on inv_all must return a counterexample
 * (formal/check.sh fails if it does not). Killed by: inv_no_stuck_cards and inv_bounded.
 */
module lapse_stuck {
  import srs_mastery_core(MUTANT = "lapse_stuck").* from "../srs_mastery"
}
