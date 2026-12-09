// -*- mode: Bluespec; -*-
/**
 * Scry SRS scheduling and Mastery ladder: drift-proof formal contract.
 *
 * Faithful integer model of the code at master (90113606):
 *   internal/srs/srs.go          transitions (the FSRS-4.5 table), apply, NextChecked,
 *                                ValidateState, checkStep, intervalDays, ImplicitSchedule
 *   internal/srs/contracts.go    RequiresNext / EnsuresNext (the Go side of this contract)
 *   internal/app/learnstage.go   MasteryOf, ConceptMastery, stabilityLevel, masteryState
 *   internal/app/study.go        Answer: a verdict comes only from the model judge (valid
 *                                verdict + non-empty reason) or the exact word diff;
 *                                practice answers never touch FSRS
 *   internal/store/topology.go   directTransition / propagate / applyCredits: implicit
 *                                credit only after a judged Right that was not revealed,
 *                                only to "proven" cards, capped at 1.5x direct stability
 *   internal/store/review_replay.go  NextReviewEvent / ReplayReview: replay re-applies the
 *                                RECORDED direct state and credits (never recomputes)
 *   intent/invariants/no-self-grading.md, scry#604 (Walking Study Good/Again gestures)
 *
 * Units. Stability is in milli-days (MIN 0.1 d = 100, direct max 3650 d, implicit max
 * 1.5 x 3650 d), difficulty in hundredths (1..10 = 100..1000), the clock in whole days.
 * Constants below are parsed by internal/srs/contracts_test.go and
 * internal/app/mastery_contracts_test.go and must equal the Go constants (drift guard).
 *
 * Abstractions. FSRS growth on a recall and shrink on a lapse use exp/pow; the model picks
 * them nondeterministically from constant sets (GROWTH_PCT, FORGET_PCT) and applies the
 * real clamps, which is an over-approximation for every safety property here. The interval
 * is exact: intervalDays = round(S / factor * (0.9^(1/decay) - 1)) = round(S) because
 * factor = 19/81 = 0.9^-2 - 1 (an exact half rounds down in float64), clamped to [1, 3650];
 * a miss is exactly 1 day.
 *
 * Mastery ladder: Queued 0 · Learning 1-3 · Mastering 4-5 (stability 2/7/21/60 days),
 * a latest Missed caps at 2, a Learn-stage run lifts at most to 3.
 *
 * Negative-control mutants: formal/srs_mastery_mutants/*.qnt instantiate srs_mastery_core
 * with MUTANT = <name>; each turns off exactly one guard of this spec. formal/check.sh
 * requires every mutant to be KILLED (a counterexample to inv_all).
 */
module srs_mastery_core {
  // "none" is the real behaviour. Any other value re-enables one known-bad behaviour.
  const MUTANT: str

  // ------------------------------------------------------------------ bounds (drift-checked)
  pure val MIN_STABILITY_MILLI: int = 100              // srs.MinStability 0.1 d
  pure val MAX_DIRECT_STABILITY_MILLI: int = 3650000   // srs.maxDays 3650 d (direct clamp)
  pure val MAX_STABILITY_MILLI: int = 5475000          // srs.MaxStability 1.5 * maxDays
  pure val MIN_DIFFICULTY_CENTI: int = 100             // srs.MinDifficulty
  pure val MAX_DIFFICULTY_CENTI: int = 1000            // srs.MaxDifficulty
  pure val MIN_INTERVAL_DAYS: int = 1                  // srs.MinInterval
  pure val MAX_INTERVAL_DAYS: int = 3650               // srs.MaxInterval
  // w[0..2] (again/hard/good -> missed/close/right), truncated to milli-days
  pure val INIT_STAB_MISSED_MILLI: int = 487
  pure val INIT_STAB_CLOSE_MILLI: int = 1400
  pure val INIT_STAB_RIGHT_MILLI: int = 3714
  // initDifficulty(g) = clamp(w4 - (g-3) w5, 1, 10), truncated to hundredths
  pure val INIT_DIFF_MISSED_CENTI: int = 762
  pure val INIT_DIFF_CLOSE_CENTI: int = 639
  pure val INIT_DIFF_RIGHT_CENTI: int = 516
  // app.stabilityLevel thresholds (milli-days) and the ladder
  pure val LEVEL2_STABILITY_MILLI: int = 2000
  pure val LEVEL3_STABILITY_MILLI: int = 7000
  pure val LEVEL4_STABILITY_MILLI: int = 21000
  pure val LEVEL5_STABILITY_MILLI: int = 60000
  pure val MISSED_CAP_LEVEL: int = 2
  pure val TUTOR_MAX_LEVEL: int = 3
  pure val MASTERING_MIN_LEVEL: int = 4
  // implicit credit cap: 1.5 x direct stability (srs.ImplicitSchedule)
  pure val CREDIT_CAP_NUM: int = 3
  pure val CREDIT_CAP_DEN: int = 2

  // ------------------------------------------------------------------ model scope
  pure val CARDS: Set[int] = Set(1, 2)
  pure val VERDICTS: Set[str] = Set("right", "close", "missed")
  pure val RECALLED: Set[str] = Set("right", "close")
  pure val JUDGES: Set[str] = Set("model", "exact")      // the only graders (study.go Answer)
  // Walking Study gestures proposed in scry#604; never a grade in Scry.
  pure val SELF_RATINGS: Set[str] = Set("again", "hard", "good", "easy")
  pure val GROWTH_PCT: Set[int] = Set(100, 130, 250, 1000)   // 1 + grow  (>= 1: r <= 1, D <= 10)
  pure val FORGET_PCT: Set[int] = Set(1, 20, 60, 100)        // forget / S before min(forget, S)
  pure val CREDIT_WEIGHT_PCT: Set[int] = Set(6, 20, 50)      // topology.go hop2 / hop1 / variant
  pure val TICKS: Set[int] = Set(1, 3, 30, 400)
  pure val LEARN_LEVELS: Set[int] = 0.to(5)

  // ------------------------------------------------------------------ types
  // One item's schedule (items row). d* are the direct_* columns.
  type Fsrs = {
    reps: int, lapses: int, stab: int, diff: int, last: int, due: int,
    dStab: int, dDue: int, proof: bool, verdict: str
  }
  // Learn-stage run (store.LearnRun): started=false is "no record".
  type Learn = { started: bool, level: int, at: int }
  // A committed review event (reviews + direct_transitions + implicit_credits).
  type Event = {
    kind: str, card: int, grader: str, verdict: str, reveal: bool,
    direct: Fsrs, credit: int, creditStab: int, creditDue: int
  }
  type Step = { kind: str, card: int, grader: str, verdict: str, credited: int }

  pure val NEW_FSRS: Fsrs = {
    reps: 0, lapses: 0, stab: 0, diff: 0, last: -1, due: -1,
    dStab: 0, dDue: -1, proof: false, verdict: ""
  }
  pure val NO_LEARN: Learn = { started: false, level: 0, at: -1 }
  pure val INIT_FSRS: int -> Fsrs = CARDS.mapBy(_ => NEW_FSRS)

  // ------------------------------------------------------------------ FSRS (srs.go)
  pure def clamp(x: int, lo: int, hi: int): int = if (x < lo) lo else if (x > hi) hi else x
  pure def min2(a: int, b: int): int = if (a < b) a else b
  pure def max2(a: int, b: int): int = if (a > b) a else b
  pure def grade(v: str): int = if (v == "right") 3 else if (v == "close") 2 else 1

  // transitions: (CardState, verdict) -> effect. Total over {new, review} x VERDICTS.
  pure def effectOf(r: int, v: str): str =
    if (r == 0) "init" else if (v == "missed") "forget" else "recall"
  pure def isLapse(r: int, v: str): bool = r > 0 and v == "missed"
  pure def minIntervalOf(v: str): bool = v == "missed"

  pure def initStab(v: str): int =
    if (v == "right") INIT_STAB_RIGHT_MILLI
    else if (v == "close") INIT_STAB_CLOSE_MILLI
    else INIT_STAB_MISSED_MILLI
  pure def initDiff(v: str): int =
    if (v == "right") INIT_DIFF_RIGHT_CENTI
    else if (v == "close") INIT_DIFF_CLOSE_CENTI
    else INIT_DIFF_MISSED_CENTI
  // clamp(w7 D0(3) + (1-w7)(D - w6 (g-3)), 1, 10) in hundredths
  pure def nextDiff(d: int, v: str): int =
    clamp((31 * INIT_DIFF_RIGHT_CENTI * 100 + 969 * (100 * d - 8975 * (grade(v) - 3))) / 100000,
          MIN_DIFFICULTY_CENTI, MAX_DIFFICULTY_CENTI)
  // Constant multipliers by case split, so Apalache stays in linear arithmetic.
  pure def scalePct(x: int, p: int): int =
    if (p == 1) x / 100 else if (p == 6) x * 6 / 100 else if (p == 20) x / 5
    else if (p == 50) x / 2 else if (p == 60) x * 3 / 5 else if (p == 100) x
    else if (p == 130) x * 13 / 10 else if (p == 250) x * 5 / 2 else x * 10
  // intervalDays: round(S) clamped to [1, 3650]. S / factor * (0.9^-2 - 1) lands a hair
  // below S in float64, so an exact half rounds DOWN: (milli + 499) / 1000. The Go test
  // TestFormalIntervalAbstractionIsExact checks this against every milli-day.
  pure def intervalDays(stab: int): int =
    if (MUTANT == "no_upper_clamp") max2((stab + 499) / 1000, MIN_INTERVAL_DAYS)
    else clamp((stab + 499) / 1000, MIN_INTERVAL_DAYS, MAX_INTERVAL_DAYS)

  // apply(t, s, now) for the table entry of (state, verdict)
  pure def nextFsrs(f: Fsrs, v: str, now: int, reveal: bool, g: int, fp: int): Fsrs = {
    val eff = effectOf(f.reps, v)
    val stab =
      if (eff == "init") initStab(v)
      else if (eff == "recall")
        (if (MUTANT == "no_upper_clamp") max2(scalePct(f.stab, g), MIN_STABILITY_MILLI)
         else clamp(scalePct(f.stab, g), MIN_STABILITY_MILLI, MAX_DIRECT_STABILITY_MILLI))
      else
        (if (MUTANT == "lapse_stuck") scalePct(f.stab, fp)
         else clamp(min2(scalePct(f.stab, fp), f.stab), MIN_STABILITY_MILLI, MAX_DIRECT_STABILITY_MILLI))
    val diff = if (eff == "init") initDiff(v) else nextDiff(f.diff, v)
    val days =
      if (MUTANT == "lapse_stuck" and eff == "forget") (stab + 499) / 1000
      else if (minIntervalOf(v)) MIN_INTERVAL_DAYS
      else intervalDays(stab)
    {
      reps: f.reps + 1,
      lapses: if (isLapse(f.reps, v)) f.lapses + 1 else f.lapses,
      stab: stab, diff: diff, last: now, due: now + days,
      dStab: stab, dDue: now + days,
      proof: v == "right" and not(reveal),   // direct_verdict, "" when revealed
      verdict: v,
    }
  }

  // ValidateState: the precondition (requires) of NextChecked
  pure def validState(f: Fsrs): bool = all {
    f.reps >= 0, f.lapses >= 0, f.lapses <= f.reps,
    f.reps == 0 or all {
      f.stab >= MIN_STABILITY_MILLI, f.stab <= MAX_STABILITY_MILLI,
      f.diff >= MIN_DIFFICULTY_CENTI, f.diff <= MAX_DIFFICULTY_CENTI,
      f.last >= 0,
      f.due - f.last >= MIN_INTERVAL_DAYS, f.due - f.last <= MAX_INTERVAL_DAYS,
    },
  }

  // checkStep / EnsuresNext: the postcondition of one direct transition
  pure def ensuresNext(f: Fsrs, n: Fsrs, v: str, now: int): bool = all {
    validState(n),
    n.reps == f.reps + 1,
    n.lapses == (if (isLapse(f.reps, v)) f.lapses + 1 else f.lapses),
    n.last == now,
    n.stab <= MAX_DIRECT_STABILITY_MILLI,
    not(minIntervalOf(v)) or n.due - now == MIN_INTERVAL_DAYS,
    // a recall never lowers stability, a lapse never raises it
    effectOf(f.reps, v) != "recall" or f.stab > MAX_DIRECT_STABILITY_MILLI or now < f.last
      or n.stab >= f.stab,
    effectOf(f.reps, v) != "forget" or n.stab <= f.stab,
  }

  // srs.ImplicitSchedule: (after, due) for a proven target
  pure def creditOf(t: Fsrs, cand: int): (int, int) = {
    val cap = t.dStab * CREDIT_CAP_NUM / CREDIT_CAP_DEN
    val after = min2(cap, t.stab + cand)
    (after, max2(t.dDue, t.last + intervalDays(after)))
  }

  // ------------------------------------------------------------------ mastery (learnstage.go)
  pure def stabilityLevel(m: int): int =
    if (m < LEVEL2_STABILITY_MILLI) 1 else if (m < LEVEL3_STABILITY_MILLI) 2
    else if (m < LEVEL4_STABILITY_MILLI) 3 else if (m < LEVEL5_STABILITY_MILLI) 4 else 5
  pure def masteryLevel(f: Fsrs, l: Learn): int = {
    val tutorCap = if (MUTANT == "tutor_lifts_mastery") 5 else TUTOR_MAX_LEVEL
    val tutor = clamp(l.level, 1, tutorCap)
    if (f.reps == 0) (if (not(l.started)) 0 else tutor)
    else {
      val base = stabilityLevel(f.stab)
      val capped = if (f.verdict == "missed" and base > MISSED_CAP_LEVEL) MISSED_CAP_LEVEL else base
      if (l.at >= 0 and l.at >= f.last and tutor > capped) tutor else capped
    }
  }
  pure def masteryState(level: int): str =
    if (level <= 0) "Queued" else if (level < MASTERING_MIN_LEVEL) "Learning" else "Mastering"
  // ConceptMastery over a concept's card levels
  pure def conceptState(levels: Set[int]): str =
    if (levels.forall(l => masteryState(l) == "Queued")) "Queued"
    else if (levels.forall(l => masteryState(l) == "Mastering")) "Mastering"
    else "Learning"

  // ------------------------------------------------------------------ replay (review_replay.go)
  pure def replayEvent(fs: int -> Fsrs, e: Event): int -> Fsrs =
    if (e.kind != "direct") fs
    else {
      val fs1 = fs.set(e.card, e.direct)
      if (e.credit == 0) fs1
      else fs1.set(e.credit, fs1.get(e.credit).with("stab", e.creditStab).with("due", e.creditDue))
    }
  pure def replay(log: List[Event]): int -> Fsrs = log.foldl(INIT_FSRS, (fs, e) => replayEvent(fs, e))
  pure def judgedRecallIn(log: List[Event], c: int): bool =
    log.foldl(false, (acc, e) => acc or all {
      e.kind == "direct", e.card == c, JUDGES.contains(e.grader), RECALLED.contains(e.verdict)
    })

  // ------------------------------------------------------------------ state
  var now: int
  var fsrs: int -> Fsrs
  var learn: int -> Learn
  var suspended: int -> bool        // deleted / out of study (RemoveItem)
  var log: List[Event]
  var prevLevel: int -> int         // ghost: mastery level before the last step
  var lastStep: Step                // ghost

  def level(c: int): int = masteryLevel(fsrs.get(c), learn.get(c))

  action init = all {
    now' = 0,
    fsrs' = INIT_FSRS,
    learn' = CARDS.mapBy(_ => NO_LEARN),
    suspended' = CARDS.mapBy(_ => false),
    log' = List(),
    prevLevel' = CARDS.mapBy(_ => 0),
    lastStep' = { kind: "init", card: 0, grader: "", verdict: "", credited: 0 },
  }

  def levels: int -> int = CARDS.mapBy(c => level(c))

  // A reachable, recorded history compressed into one start state, for fast bounded
  // model checking: card 1 is a proven Mastering card at the 3650-day direct ceiling
  // (one judged Right in the log); card 2 is new. Every mutant breaks inv_all within one
  // step of here, so Apalache kills them at --length=1 instead of unrolling the many
  // reviews it takes to reach the ceiling from `init`. The real spec must satisfy inv_all
  // here and from it (formal/check.sh checks both).
  pure val SEEDED_FSRS: Fsrs = {
    reps: 1, lapses: 0, stab: MAX_DIRECT_STABILITY_MILLI, diff: INIT_DIFF_RIGHT_CENTI,
    last: 0, due: MAX_INTERVAL_DAYS, dStab: MAX_DIRECT_STABILITY_MILLI, dDue: MAX_INTERVAL_DAYS,
    proof: true, verdict: "right",
  }
  action init_seeded = all {
    now' = 0,
    fsrs' = INIT_FSRS.set(1, SEEDED_FSRS),
    learn' = CARDS.mapBy(_ => NO_LEARN),
    suspended' = CARDS.mapBy(_ => false),
    log' = List({
      kind: "direct", card: 1, grader: "model", verdict: "right", reveal: false,
      direct: SEEDED_FSRS, credit: 0, creditStab: 0, creditDue: 0,
    }),
    prevLevel' = CARDS.mapBy(c => if (c == 1) 5 else 0),
    lastStep' = { kind: "init", card: 0, grader: "", verdict: "", credited: 0 },
  }

  // A judged review: Answer -> RecordJudgedAnswer -> NextChecked -> directTransition,
  // with implicit credit to the other card when it is proven.
  action review(c: int, v: str, grader: str, reveal: bool, g: int, fp: int, w: int, credit: bool): bool = {
    val f = fsrs.get(c)
    val n = nextFsrs(f, v, now, reveal, g, fp)
    val gain = max2(0, n.stab - f.stab)
    val tgt = CARDS.fold(0, (acc, x) => if (x != c) x else acc)
    val t = fsrs.get(tgt)
    val cr = creditOf(t, scalePct(gain, w))
    val doCredit = all {
      credit, v == "right", not(reveal), gain > 0, tgt != 0,
      t.proof, not(suspended.get(tgt)), cr._1 >= t.stab,   // Delta < 0 is an error in propagate
    }
    val fs1 = fsrs.set(c, n)
    val fs2 = if (doCredit) fs1.set(tgt, t.with("stab", cr._1).with("due", cr._2)) else fs1
    val logged = if (doCredit and MUTANT != "unlogged_credit") tgt else 0
    all {
      not(suspended.get(c)),
      JUDGES.contains(grader),
      validState(f),                      // requires (NextChecked)
      now' = now,
      fsrs' = fs2,
      learn' = learn,
      suspended' = suspended,
      log' = log.append({
        kind: "direct", card: c, grader: grader, verdict: v, reveal: reveal, direct: n,
        credit: logged, creditStab: cr._1, creditDue: cr._2,
      }),
      prevLevel' = levels,
      lastStep' = { kind: "review", card: c, grader: grader, verdict: v, credited: if (doCredit) tgt else 0 },
    }
  }

  // A practice answer is judged and logged but never touches FSRS.
  action practice(c: int, v: str, grader: str): bool = all {
    not(suspended.get(c)),
    JUDGES.contains(grader),
    now' = now, fsrs' = fsrs, learn' = learn, suspended' = suspended,
    log' = log.append({
      kind: "practice", card: c, grader: grader, verdict: v, reveal: false, direct: fsrs.get(c),
      credit: 0, creditStab: 0, creditDue: 0,
    }),
    prevLevel' = levels,
    lastStep' = { kind: "practice", card: c, grader: grader, verdict: v, credited: 0 },
  }

  // Learn stage (Socratic tutor): stores a run; never touches FSRS.
  action learnTurn(c: int, lv: int, finished: bool): bool = all {
    not(suspended.get(c)),
    now' = now, fsrs' = fsrs, suspended' = suspended, log' = log,
    learn' = learn.set(c, { started: true, level: lv, at: if (finished) now else learn.get(c).at }),
    prevLevel' = levels,
    lastStep' = { kind: "learn", card: c, grader: "tutor", verdict: "", credited: 0 },
  }

  // scry#604 Walking Study gesture (Good / Again ...). Scry never admits it as a grade:
  // no FSRS change, no log entry. The self_grade_shortcut mutant admits it.
  action selfGrade(c: int, rating: str): bool = {
    val f = fsrs.get(c)
    val shortcut = {
      reps: f.reps + 1, lapses: f.lapses, stab: max2(f.stab, LEVEL4_STABILITY_MILLI),
      diff: if (f.reps == 0) INIT_DIFF_RIGHT_CENTI else f.diff, last: now, due: now + 21,
      dStab: max2(f.stab, LEVEL4_STABILITY_MILLI), dDue: now + 21, proof: true, verdict: "right",
    }
    all {
      not(suspended.get(c)),
      now' = now, learn' = learn, suspended' = suspended,
      fsrs' = if (MUTANT == "self_grade_shortcut") fsrs.set(c, shortcut) else fsrs,
      log' = if (MUTANT == "self_grade_shortcut")
               log.append({ kind: "direct", card: c, grader: "self", verdict: "right", reveal: false,
                            direct: shortcut, credit: 0, creditStab: 0, creditDue: 0 })
             else log,
      prevLevel' = levels,
      lastStep' = { kind: if (MUTANT == "self_grade_shortcut") "self_grade" else "self_grade_rejected",
                    card: c, grader: "self", verdict: rating, credited: 0 },
    }
  }

  action tick(d: int): bool = all {
    now' = now + d, fsrs' = fsrs, learn' = learn, suspended' = suspended, log' = log,
    prevLevel' = levels,
    lastStep' = { kind: "tick", card: 0, grader: "", verdict: "", credited: 0 },
  }

  action suspend(c: int): bool = all {
    not(suspended.get(c)),
    now' = now, fsrs' = fsrs, learn' = learn, log' = log,
    suspended' = suspended.set(c, true),
    prevLevel' = levels,
    lastStep' = { kind: "suspend", card: c, grader: "", verdict: "", credited: 0 },
  }

  action step = {
    nondet c = CARDS.oneOf()
    nondet v = VERDICTS.oneOf()
    nondet grader = JUDGES.oneOf()
    nondet reveal = Set(true, false).oneOf()
    nondet g = GROWTH_PCT.oneOf()
    nondet fp = FORGET_PCT.oneOf()
    nondet w = CREDIT_WEIGHT_PCT.oneOf()
    nondet credit = Set(true, false).oneOf()
    nondet lv = LEARN_LEVELS.oneOf()
    nondet finished = Set(true, false).oneOf()
    nondet rating = SELF_RATINGS.oneOf()
    nondet d = TICKS.oneOf()
    any {
      review(c, v, grader, reveal, g, fp, w, credit),
      practice(c, v, grader),
      learnTurn(c, lv, finished),
      selfGrade(c, rating),
      tick(d),
      suspend(c),
    }
  }

  // ------------------------------------------------------------------ invariants
  // Zero stuck cards: every live card satisfies NextChecked's precondition, the table is
  // total for its state, and EVERY possible next review keeps it valid (no absorbing state).
  val inv_no_stuck_cards: bool = CARDS.forall(c => suspended.get(c) or {
    val f = fsrs.get(c)
    all {
      validState(f),
      VERDICTS.forall(v => Set("init", "recall", "forget").contains(effectOf(f.reps, v))),
      // growth only matters for a recall, shrink only for a miss (Init ignores both)
      RECALLED.forall(v => GROWTH_PCT.forall(g =>
        ensuresNext(f, nextFsrs(f, v, now, false, g, 100), v, now))),
      FORGET_PCT.forall(fp => ensuresNext(f, nextFsrs(f, "missed", now, false, 100, fp), "missed", now)),
    }
  })

  // Bounded review intervals: stability, difficulty and interval stay within srs bounds.
  val inv_bounded: bool = CARDS.forall(c => {
    val f = fsrs.get(c)
    f.reps == 0 or all {
      f.stab >= MIN_STABILITY_MILLI, f.stab <= MAX_STABILITY_MILLI,
      f.dStab >= MIN_STABILITY_MILLI, f.dStab <= MAX_DIRECT_STABILITY_MILLI,
      f.stab <= f.dStab * CREDIT_CAP_NUM / CREDIT_CAP_DEN,
      f.diff >= MIN_DIFFICULTY_CENTI, f.diff <= MAX_DIFFICULTY_CENTI,
      f.due - f.last >= MIN_INTERVAL_DAYS, f.due - f.last <= MAX_INTERVAL_DAYS,
    }
  })

  // No self-grading: every FSRS-changing event in the durable log was graded by a judge.
  val inv_no_self_graded_event: bool =
    log.foldl(true, (ok, e) => ok and (e.kind != "direct" or JUDGES.contains(e.grader)))

  // Mastery requires evidence: a Mastering card has been reviewed, its latest verdict is not
  // Missed, its stability is >= 21 days, and the log holds a judged recall (right/close).
  val inv_mastery_requires_judged_recall: bool = CARDS.forall(c => {
    val f = fsrs.get(c)
    masteryState(level(c)) != "Mastering" or all {
      f.reps > 0, f.verdict != "missed", f.stab >= LEVEL4_STABILITY_MILLI, judgedRecallIn(log, c),
    }
  })

  // Monotonic mastery: a card enters Mastering only on its own judged recall or an implicit
  // credit to a proven card; never on a Learn turn, a tick, practice or a gesture.
  val inv_mastery_rises_only_on_judged_recall: bool = CARDS.forall(c =>
    not(prevLevel.get(c) < MASTERING_MIN_LEVEL and level(c) >= MASTERING_MIN_LEVEL) or any {
      all { lastStep.kind == "review", lastStep.card == c, RECALLED.contains(lastStep.verdict),
            JUDGES.contains(lastStep.grader) },
      all { lastStep.kind == "review", lastStep.credited == c, fsrs.get(c).proof },
    })

  val inv_concept_mastery: bool =
    conceptState(CARDS.map(c => level(c))) != "Mastering"
      or CARDS.forall(c => masteryState(level(c)) == "Mastering")

  // Replay determinism: folding the recorded log from the empty state rebuilds every schedule.
  val inv_replay_determinism: bool = replay(log) == fsrs

  val inv_all: bool = all {
    inv_no_stuck_cards,
    inv_bounded,
    inv_no_self_graded_event,
    inv_mastery_requires_judged_recall,
    inv_mastery_rises_only_on_judged_recall,
    inv_concept_mastery,
    inv_replay_determinism,
  }

  // ------------------------------------------------------------------ non-vacuity witnesses
  // Each must be VIOLATED on a reachable trace: the interesting states (Mastering, a
  // lapse, an implicit credit, a 3650-day interval) are actually reached while inv_all
  // holds. The required gate is deterministic: module srs_mastery has one run test per
  // witness, named witness_<name>_reachedTest, that starts from `init`, checks inv_all
  // after every step and ends with not(witness_<name>). formal/check.sh requires all
  // four; random simulation of the witnesses is supplemental evidence only.
  val witness_no_mastering: bool = CARDS.forall(c => level(c) < MASTERING_MIN_LEVEL)
  val witness_no_lapse: bool = CARDS.forall(c => fsrs.get(c).lapses == 0)
  val witness_no_credit: bool = CARDS.forall(c => fsrs.get(c).stab <= fsrs.get(c).dStab)
  val witness_no_long_interval: bool =
    CARDS.forall(c => fsrs.get(c).due - fsrs.get(c).last < MAX_INTERVAL_DAYS)
}

// The real Scry behaviour. `quint run formal/srs_mastery.qnt --main=srs_mastery --invariant=inv_all`
module srs_mastery {
  import srs_mastery_core(MUTANT = "none").*

  run judgedRecallReachesMasteringTest =
    init
      .then(review(1, "right", "model", false, 100, 100, 6, false))
      .then(tick(3)).then(review(1, "right", "model", false, 1000, 100, 6, false))
      .expect(all { fsrs.get(1).stab == 37140, level(1) == 4, masteryState(level(1)) == "Mastering", inv_all })

  run missedComesBackTomorrowAndCapsLevelTest =
    init
      .then(review(1, "right", "exact", false, 100, 100, 6, false))
      .then(review(1, "right", "exact", false, 1000, 100, 6, false))
      .then(tick(30)).then(review(1, "missed", "model", false, 100, 100, 6, false))
      .expect(all {
        fsrs.get(1).lapses == 1, fsrs.get(1).due - fsrs.get(1).last == 1,
        fsrs.get(1).stab <= 37140, level(1) <= 2, inv_all,
      })

  run selfGradeGestureIsNeverAGradeTest =
    init
      .then(selfGrade(1, "good")).then(selfGrade(1, "easy"))
      .expect(all { fsrs.get(1) == NEW_FSRS, log.length() == 0, level(1) == 0, inv_all })

  run learnStageNeverLiftsToMasteringTest =
    init
      .then(learnTurn(1, 5, true))
      .expect(all { level(1) == TUTOR_MAX_LEVEL, masteryState(level(1)) == "Learning", inv_all })

  run implicitCreditOnlyToProvenCardsTest =
    init
      .then(review(2, "right", "model", false, 100, 100, 50, false))
      .then(review(1, "right", "model", false, 100, 100, 50, true))
      .then(tick(3)).then(review(1, "right", "model", false, 1000, 100, 50, true))
      .expect(all {
        fsrs.get(2).stab > fsrs.get(2).dStab, fsrs.get(2).stab <= fsrs.get(2).dStab * 3 / 2,
        replay(log) == fsrs, inv_all,
      })

  run revealedRightNeverPropagatesTest =
    init
      .then(review(2, "right", "model", false, 100, 100, 50, false))
      .then(review(1, "right", "model", true, 100, 100, 50, true))
      .expect(all { fsrs.get(2).stab == fsrs.get(2).dStab, not(fsrs.get(1).proof), inv_all })

  run practiceNeverTouchesScheduleTest =
    init
      .then(practice(1, "right", "exact"))
      .expect(all { fsrs.get(1) == NEW_FSRS, log.length() == 1, inv_all })

  run seededStartSatisfiesInvariantsTest =
    init_seeded
      .expect(all { level(1) == 5, masteryState(level(1)) == "Mastering", replay(log) == fsrs, inv_all })

  // ---------------------------------------------------------------- non-vacuity witnesses
  // Deterministic traces from `init` (formal/check.sh gates on these four names).

  run witness_no_mastering_reachedTest =
    init.expect(inv_all)
      .then(review(1, "right", "model", false, 100, 100, 6, false)).expect(inv_all)
      .then(tick(3)).expect(inv_all)
      .then(review(1, "right", "model", false, 1000, 100, 6, false)).expect(inv_all)
      .expect(all { not(witness_no_mastering), masteryState(level(1)) == "Mastering" })

  run witness_no_lapse_reachedTest =
    init.expect(inv_all)
      .then(review(1, "right", "exact", false, 100, 100, 6, false)).expect(inv_all)
      .then(tick(3)).expect(inv_all)
      .then(review(1, "missed", "model", false, 100, 60, 6, false)).expect(inv_all)
      .expect(all { not(witness_no_lapse), fsrs.get(1).lapses == 1 })

  run witness_no_credit_reachedTest =
    init.expect(inv_all)
      .then(review(2, "right", "model", false, 100, 100, 50, false)).expect(inv_all)
      .then(review(1, "right", "model", false, 100, 100, 50, true)).expect(inv_all)
      .expect(all { not(witness_no_credit), fsrs.get(2).stab > fsrs.get(2).dStab, lastStep.credited == 2 })

  run witness_no_long_interval_reachedTest =
    init.expect(inv_all)
      .then(review(1, "right", "model", false, 100, 100, 6, false)).expect(inv_all)
      .then(tick(3)).expect(inv_all)
      .then(review(1, "right", "model", false, 1000, 100, 6, false)).expect(inv_all)
      .then(tick(30)).expect(inv_all)
      .then(review(1, "right", "model", false, 1000, 100, 6, false)).expect(inv_all)
      .then(tick(400)).expect(inv_all)
      .then(review(1, "right", "model", false, 1000, 100, 6, false)).expect(inv_all)
      .expect(all {
        not(witness_no_long_interval),
        fsrs.get(1).stab == MAX_DIRECT_STABILITY_MILLI,
        fsrs.get(1).due - fsrs.get(1).last == MAX_INTERVAL_DAYS,
      })

  run upperClampHoldsTest =
    init
      .then(review(1, "right", "model", false, 100, 100, 6, false))
      .then(review(1, "right", "model", false, 1000, 100, 6, false))
      .then(review(1, "right", "model", false, 1000, 100, 6, false))
      .then(review(1, "right", "model", false, 1000, 100, 6, false))
      .then(review(1, "right", "model", false, 1000, 100, 6, false))
      .expect(all { fsrs.get(1).stab == MAX_DIRECT_STABILITY_MILLI,
                    fsrs.get(1).due - fsrs.get(1).last == MAX_INTERVAL_DAYS, inv_all })
}
