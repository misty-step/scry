// -*- mode: Bluespec; -*-
/**
 * Negative-control mutant: Learn-stage tutor level lifts a card into Mastering.
 *
 * MasteryOf stops capping the Learn run's level at 3, so a tutor conversation with a stored level of 4-5 grants Mastering with no judged recall at all.
 * Expected: KILLED. `quint run` / `quint verify` on inv_all must return a counterexample
 * (formal/check.sh fails if it does not). Killed by: inv_mastery_requires_judged_recall and inv_mastery_rises_only_on_judged_recall.
 */
module tutor_lifts_mastery {
  import srs_mastery_core(MUTANT = "tutor_lifts_mastery").* from "../srs_mastery"
}
