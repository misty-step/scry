// -*- mode: Bluespec; -*-
/**
 * Negative-control mutant: self-grade shortcut straight to Mastering (scry#604 Walking Study gesture).
 *
 * A Good/Easy/Again gesture is admitted as a grade: the card gains a rep, 21 days of stability and a Right verdict without any model or exact-diff judgment.
 * Expected: KILLED. `quint run` / `quint verify` on inv_all must return a counterexample
 * (formal/check.sh fails if it does not). Killed by: inv_no_self_graded_event and inv_mastery_requires_judged_recall.
 */
module self_grade_shortcut {
  import srs_mastery_core(MUTANT = "self_grade_shortcut").* from "../srs_mastery"
}
