/**
 * Realistic non-Markov Scry learner simulator grounded in Scry's actual review model
 * (pace.ts timings, schedule.ts FSRS-7 fuzz/day boundaries, link.how='like' interference clusters,
 * missed days / multi-day vacations, late reviews, session fatigue, response latency, and
 * noisy self-grades vs calibrated rubric grades).
 */
import { curve, FSRS7Algorithm, FSRS7_DEFAULT_WEIGHTS, FSRS7_MODEL_BOUNDS, type FSRS7State } from 'ts-fsrs/models/fsrs-7';

export const DAY = 86_400_000;
export const HOUR = 3_600_000;
export const MINUTE = 60_000;

export type Grade = 1 | 2 | 3 | 4; // 1=Miss, 2=Hard/Close, 3=Good/Right, 4=Easy/Already
export type IdeaKind = 'concept' | 'fact' | 'symbol';
export type SuiteId = 'core_scry' | 'noisy_self_grade' | 'high_interference' | 'historical_dist' | 'clean_fsrs7';

export interface SuiteConfig {
  id: SuiteId;
  name: string;
  tagline: string;
  nCards: number;
  studyDays: number;
  delayDays: number;
  dailyCapMinutes: number;
  /** Probability of skipping an ordinary day */
  skipProb: number;
  /** Number of multi-day vacations (4-11 days) during the study window */
  vacations: number;
  /** Fraction of cards belonging to confusable `like` clusters */
  interferenceShare: number;
  /** Strength of sibling interference in log-odds */
  interferenceStrength: number;
  /** Half-life of sibling interference in days */
  interferenceTauDays: number;
  /** Session fatigue logit slope after card 16 */
  fatigueStrength: number;
  /** Post-absence rust logit penalty */
  rustStrength: number;
  /** False-pass probability (optimistic self-grade or rubric false pass) */
  falsePassProb: number;
  /** False-miss probability (harsh self-grade or rubric false miss) */
  falseMissProb: number;
  /** Whether learner retention drifts mid-semester (non-stationary) */
  driftStrength: number;
  /** Pure FSRS-7 ground truth (negative control) */
  pureFsrs7GroundTruth: boolean;
  /** Heavy-tailed empirical difficulty & burst distribution (Anki-10k style) */
  heavyTailDist: boolean;
}

export const SUITES: Record<SuiteId, SuiteConfig> = {
  core_scry: {
    id: 'core_scry',
    name: 'Core Realistic Scry',
    tagline: 'Missed days, vacations, like-cluster interference, session fatigue, calibrated rubric (1.5% FP / 3% FM)',
    nCards: 60,
    studyDays: 90,
    delayDays: 30,
    dailyCapMinutes: 25,
    skipProb: 0.14,
    vacations: 2,
    interferenceShare: 0.55,
    interferenceStrength: 0.36,
    interferenceTauDays: 2.2,
    fatigueStrength: 0.22,
    rustStrength: 0.24,
    falsePassProb: 0.015,
    falseMissProb: 0.03,
    driftStrength: 0.14,
    pureFsrs7GroundTruth: false,
    heavyTailDist: false,
  },
  noisy_self_grade: {
    id: 'noisy_self_grade',
    name: 'Noisy Self-Grading (Anki-like)',
    tagline: '16% optimistic self-grade inflation on shaky recalls + response-latency clues + missed days',
    nCards: 60,
    studyDays: 90,
    delayDays: 30,
    dailyCapMinutes: 25,
    skipProb: 0.16,
    vacations: 2,
    interferenceShare: 0.50,
    interferenceStrength: 0.34,
    interferenceTauDays: 2.0,
    fatigueStrength: 0.24,
    rustStrength: 0.25,
    falsePassProb: 0.16,
    falseMissProb: 0.045,
    driftStrength: 0.15,
    pureFsrs7GroundTruth: false,
    heavyTailDist: false,
  },
  high_interference: {
    id: 'high_interference',
    name: 'High-Interference Lookalikes',
    tagline: '85% confusable sibling clusters (vocab / NATO / formulas) with strong retroactive interference',
    nCards: 60,
    studyDays: 90,
    delayDays: 30,
    dailyCapMinutes: 25,
    skipProb: 0.12,
    vacations: 1,
    interferenceShare: 0.85,
    interferenceStrength: 0.68,
    interferenceTauDays: 2.8,
    fatigueStrength: 0.20,
    rustStrength: 0.22,
    falsePassProb: 0.02,
    falseMissProb: 0.03,
    driftStrength: 0.10,
    pureFsrs7GroundTruth: false,
    heavyTailDist: false,
  },
  historical_dist: {
    id: 'historical_dist',
    name: 'Historical Long-Tail Distribution',
    tagline: 'Anki-10k-calibrated bimodal leech tail, weekend/vacation clusters, and mid-semester retention drift',
    nCards: 60,
    studyDays: 90,
    delayDays: 30,
    dailyCapMinutes: 25,
    skipProb: 0.19,
    vacations: 2,
    interferenceShare: 0.60,
    interferenceStrength: 0.42,
    interferenceTauDays: 2.5,
    fatigueStrength: 0.26,
    rustStrength: 0.30,
    falsePassProb: 0.09,
    falseMissProb: 0.04,
    driftStrength: 0.28,
    pureFsrs7GroundTruth: false,
    heavyTailDist: true,
  },
  clean_fsrs7: {
    id: 'clean_fsrs7',
    name: 'Clean FSRS-7 Control',
    tagline: 'Negative control: pure FSRS-7 Markov ground truth, zero interference, zero noise, zero fatigue',
    nCards: 60,
    studyDays: 90,
    delayDays: 30,
    dailyCapMinutes: 25,
    skipProb: 0.05,
    vacations: 0,
    interferenceShare: 0,
    interferenceStrength: 0,
    interferenceTauDays: 1,
    fatigueStrength: 0,
    rustStrength: 0,
    falsePassProb: 0,
    falseMissProb: 0,
    driftStrength: 0,
    pureFsrs7GroundTruth: true,
    heavyTailDist: false,
  },
};

/** Deterministic mulberry32 PRNG */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Box-Muller standard normal draw */
export function randn(u: () => number): number {
  const u1 = Math.max(1e-12, u());
  const u2 = u();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

export function sigmoid(x: number): number {
  if (x >= 0) {
    const z = Math.exp(-x);
    return 1 / (1 + z);
  }
  const z = Math.exp(x);
  return z / (1 + z);
}

export function logit(p: number): number {
  const c = Math.min(1 - 1e-6, Math.max(1e-6, p));
  return Math.log(c / (1 - c));
}

export interface SimCard {
  id: number;
  kind: IdeaKind;
  cluster: number; // -1 if isolated, >=0 if in a `like` interference cluster
  /** Intrinsic card difficulty multiplier (>1 harder, <1 easier) */
  difficulty: number;
  /** Whether this card is a stubborn leech */
  leech: boolean;
  /** Latent memory state (non-Markov dual-trace) */
  sFast: number;
  sSlow: number;
  wFast: number;
  reps: number;
  lapses: number;
  lastReviewDay: number; // -1 if unseen
  lastScheduledInterval: number;
  /** Used only in Suite E (pure FSRS-7 negative control) */
  fsrsTrueState: FSRS7State | null;
}

export interface LearnerProfile {
  seed: number;
  /** Individual retention multiplier (0.45..1.85) */
  retentionScale: number;
  /** Individual consolidation speed multiplier */
  gainScale: number;
  /** Individual forgetting exponent */
  decayExp: number;
  /** Individual interference sensitivity */
  interferenceSens: number;
  /** Individual pace multiplier (grounded in Scry pace.ts) */
  paceScale: number;
  /** Pre-generated absent days */
  absentDays: Set<number>;
  /** Mid-semester stress/drift window [start, end, factor] */
  driftWindow: [number, number, number];
  /** Ground-truth FSRS-7 weights (used only in Suite E) */
  trueFsrsWeights: number[];
}

export interface ReviewEvent {
  day: number;
  cardId: number;
  cluster: number;
  dtDays: number;
  scheduledDays: number;
  grade: Grade;
  trueRecalled: boolean;
  trueProb: number;
  sameDay: boolean;
  responseSec: number;
  sessionIndex: number;
  daysSinceLastSession: number;
  clusterInterference: number;
  repsBefore: number;
  lapsesBefore: number;
}

/** Scry pace.ts durations in minutes */
function learnMinutes(kind: IdeaKind, paceScale: number): number {
  const baseSec = kind === 'concept' ? 90 : kind === 'fact' ? 45 : 20;
  return (baseSec * paceScale) / 60;
}

function reviewMinutes(kind: IdeaKind, responseSec: number, paceScale: number, missed: boolean): number {
  const readSec = (missed ? 11 : 6) * paceScale;
  const kindPad = kind === 'concept' ? 2 : 0;
  return (responseSec + readSec + kindPad) / 60;
}

export function buildLearner(suite: SuiteConfig, seed: number): { profile: LearnerProfile; cards: SimCard[] } {
  const u = rng(seed);
  // Heterogeneous population: log-normal retention scale, wider in historical_dist
  const sigmaRet = suite.heavyTailDist ? 0.36 : 0.28;
  const retentionScale = Math.min(2.1, Math.max(0.38, Math.exp(randn(u) * sigmaRet)));
  const gainScale = Math.min(1.5, Math.max(0.65, Math.exp(randn(u) * 0.18)));
  const decayExp = Math.min(0.65, Math.max(0.24, 0.42 + randn(u) * 0.08));
  const interferenceSens = Math.min(1.6, Math.max(0.55, 1.0 + randn(u) * 0.25));
  const paceScale = Math.min(1.5, Math.max(0.7, Math.exp(randn(u) * 0.16)));

  const absentDays = new Set<number>();
  // Never skip day 0 so everyone starts cleanly
  for (let d = 1; d < suite.studyDays; d++) {
    const weekendBump = suite.heavyTailDist && (d % 7 === 5 || d % 7 === 6) ? 0.08 : 0;
    if (u() < suite.skipProb + weekendBump) absentDays.add(d);
  }
  // Multi-day vacations
  for (let v = 0; v < suite.vacations; v++) {
    const start = 18 + Math.floor(u() * Math.max(10, suite.studyDays - 32));
    const len = 4 + Math.floor(u() * 8); // 4..11 days
    for (let d = start; d < Math.min(suite.studyDays - 3, start + len); d++) absentDays.add(d);
  }

  const driftStart = 30 + Math.floor(u() * 25);
  const driftLen = 14 + Math.floor(u() * 14);
  const driftFactor = suite.driftStrength > 0 ? Math.exp(-suite.driftStrength * (0.7 + 0.6 * u())) : 1.0;

  // Individualized true FSRS-7 weights for Suite E (negative control)
  const trueFsrsWeights = FSRS7_DEFAULT_WEIGHTS.map((w, idx) => {
    if (idx < 4) return w * retentionScale;
    if (idx === 7) return Math.max(0.01, w + Math.log(retentionScale) * 0.25);
    return w;
  });

  const cards: SimCard[] = [];
  const nClustered = Math.round(suite.nCards * suite.interferenceShare);
  const clusterSize = 4;
  for (let i = 0; i < suite.nCards; i++) {
    const kind: IdeaKind = i % 3 === 0 ? 'concept' : i % 3 === 1 ? 'fact' : 'symbol';
    const cluster = i < nClustered ? Math.floor(i / clusterSize) : -1;
    let leech = false;
    let difficulty = Math.exp(randn(u) * 0.35);
    if (suite.heavyTailDist) {
      // Bimodal empirical tail: ~15% stubborn leeches, ~25% easy cards
      const roll = u();
      if (roll < 0.15) {
        leech = true;
        difficulty = 2.0 + u() * 1.4;
      } else if (roll < 0.40) {
        difficulty = 0.45 + u() * 0.25;
      }
    } else if (u() < 0.10) {
      leech = true;
      difficulty = 1.85 + u() * 0.9;
    }
    difficulty = Math.min(3.5, Math.max(0.35, difficulty));

    cards.push({
      id: i,
      kind,
      cluster,
      difficulty,
      leech,
      sFast: 0,
      sSlow: 0,
      wFast: 0.35,
      reps: 0,
      lapses: 0,
      lastReviewDay: -1,
      lastScheduledInterval: 1,
      fsrsTrueState: null,
    });
  }

  return {
    profile: {
      seed,
      retentionScale,
      gainScale,
      decayExp,
      interferenceSens,
      paceScale,
      absentDays,
      driftWindow: [driftStart, driftStart + driftLen, driftFactor],
      trueFsrsWeights,
    },
    cards,
  };
}

/** Compute active cross-card interference on card i at current day from cluster siblings */
export function computeClusterInterference(
  cards: readonly SimCard[],
  card: SimCard,
  day: number,
  tauDays: number,
  todayReviewedClusters: Map<number, number>
): number {
  if (card.cluster < 0 || tauDays <= 0) return 0;
  let sum = 0;
  for (const other of cards) {
    if (other.id === card.id || other.cluster !== card.cluster || other.lastReviewDay < 0) continue;
    const dt = Math.max(0, day - other.lastReviewDay);
    if (dt < tauDays * 4) {
      sum += Math.exp(-dt / tauDays);
    }
  }
  // Extra acute interference if siblings in the same cluster were reviewed earlier in the SAME session
  const sameDayCount = todayReviewedClusters.get(card.cluster) ?? 0;
  return sum + 0.65 * sameDayCount;
}

/** True unperturbed latent recall at `day` (used both for review outcomes and Day 120 delayed probe) */
export function trueBaseRecall(
  card: SimCard,
  day: number,
  profile: LearnerProfile,
  suite: SuiteConfig
): number {
  if (card.reps === 0 || card.lastReviewDay < 0) return 0;
  const dt = Math.max(0, day - card.lastReviewDay);
  if (suite.pureFsrs7GroundTruth) {
    if (!card.fsrsTrueState) return 0;
    return curve(profile.trueFsrsWeights, dt, card.fsrsTrueState).retrievability;
  }
  const [dStart, dEnd, dFactor] = profile.driftWindow;
  const drift = day >= dStart && day <= dEnd ? dFactor : 1.0;
  const effFast = Math.max(0.08, card.sFast * drift);
  const effSlow = Math.max(0.25, card.sSlow * drift);
  const rFast = Math.pow(1 + (dt / effFast) * 0.42, -0.68);
  const rSlow = Math.pow(1 + (dt / effSlow) * 0.22, -profile.decayExp * 0.82);
  return Math.min(0.998, Math.max(0.002, card.wFast * rFast + (1 - card.wFast) * rSlow));
}

/** Update true latent memory after a review event */
function updateTrueMemory(
  card: SimCard,
  day: number,
  trueRecalled: boolean,
  hardRecall: boolean,
  interference: number,
  fatigue: number,
  profile: LearnerProfile,
  suite: SuiteConfig,
  fsrsTruthAlgo: FSRS7Algorithm
): void {
  const dt = card.lastReviewDay < 0 ? 0 : Math.max(0, day - card.lastReviewDay);
  if (suite.pureFsrs7GroundTruth) {
    const g: Grade = !trueRecalled ? 1 : hardRecall ? 2 : 3;
    card.fsrsTrueState = fsrsTruthAlgo.next_state(card.fsrsTrueState, dt, g);
    card.reps += 1;
    if (!trueRecalled) card.lapses += 1;
    card.lastReviewDay = day;
    return;
  }

  if (card.reps === 0) {
    // First encoding (lesson + initial recall, calibrated to ~4-5d human S0)
    const initBase = (trueRecalled ? 4.2 : 1.1) * profile.retentionScale / Math.pow(card.difficulty, 0.72);
    const encPenalty = 1 / (1 + 0.12 * interference + 0.10 * fatigue);
    card.sFast = Math.max(0.3, initBase * 0.65 * encPenalty);
    card.sSlow = Math.max(0.8, initBase * 1.35 * encPenalty);
    card.wFast = 0.36;
    card.reps = 1;
    if (!trueRecalled) card.lapses = 1;
    card.lastReviewDay = day;
    return;
  }

  const rBefore = trueBaseRecall(card, day, profile, suite);
  // Interference & fatigue impair consolidation (cognitive cost of crowded lookalike reviews)
  const encQuality = Math.max(0.55, 1 - 0.12 * Math.min(2.5, interference) - 0.10 * fatigue);

  if (trueRecalled) {
    // Desirable difficulty / spacing effect: retrieving at lower R produces larger consolidation gain
    const spacingBonus = 0.85 + 3.6 * Math.pow(Math.max(0.02, 1 - rBefore), 0.64);
    const hardMod = hardRecall ? 0.76 : 1.0;
    const diffMod = 1 / Math.pow(card.difficulty, 0.48);
    const leechCap = card.leech ? 0.72 : 1.0;
    const growth = 1 + spacingBonus * hardMod * diffMod * profile.gainScale * encQuality * leechCap;
    card.sSlow = Math.min(3650, card.sSlow * growth);
    card.sFast = Math.min(180, Math.max(card.sFast * 1.55, card.sSlow * 0.28));
    // Memory shifts gradually from fast episodic to slow consolidated trace
    card.wFast = Math.max(0.04, card.wFast * 0.72);
  } else {
    // True lapse: slow trace partially decays, fast trace resets to short re-encoding
    const retainFrac = card.leech ? 0.35 : 0.48;
    card.sSlow = Math.max(0.9, Math.pow(card.sSlow, 0.62) * retainFrac * profile.retentionScale / Math.pow(card.difficulty, 0.30));
    card.sFast = Math.max(0.35, 1.1 * profile.retentionScale / Math.pow(card.difficulty, 0.40));
    card.wFast = Math.min(0.52, card.wFast + 0.14);
    card.lapses += 1;
  }
  card.reps += 1;
  card.lastReviewDay = day;
}

/** Scheduler interface implemented by all 5 arms (FSRS-7 Default, FSRS-7 Fit, RWKV-P Card-Only, RWKV-P Full, Hybrid) */
export interface SchedulerArm {
  readonly id: string;
  readonly name: string;
  /** Create fresh per-learner state */
  createLearnerState(nCards: number, cards: readonly SimCard[], targetRetention: number): SchedulerLearnerState;
}

export interface SchedulerContext {
  day: number;
  cardId: number;
  cluster: number;
  dtDays: number;
  scheduledDays: number;
  sameDay: boolean;
  sessionIndex: number;
  daysSinceLastSession: number;
  clusterInterference: number;
  repsBefore: number;
  lapsesBefore: number;
}

export interface SchedulerLearnerState {
  /** Predict recall probability at `day` (for calibration & ordering) */
  predictRecall(cardId: number, day: number, ctx: SchedulerContext): number;
  /** Record observed review and return next scheduled interval in days (>= 1) */
  observe(ev: ReviewEvent): number;
  /** Optional periodic refit (used by FSRS-7 Personalized via WASM) */
  maybeRefit?(day: number): Promise<void>;
  /** Optional interference-aware scheduling dispersion tweak */
  disperseDue?(cardId: number, baseDueDay: number, cards: readonly SimCard[], dueDays: Int32Array): number;
}

export interface EpisodeMetrics {
  seed: number;
  suite: SuiteId;
  armId: string;
  targetRetention: number;
  totalStudyMinutes: number;
  reviewCount: number;
  lessonMinutes: number;
  reviewMinutes: number;
  /** Mean true latent recall across all 60 cards at Day 120 (30 days after Day 90 ends) */
  delayedRecall30d: number;
  /** Fraction of cards holding >= 0.90 recall at Day 120 */
  cardsAbove90At30d: number;
  /** Mean true recall during active maintenance window (Days 60..89) */
  activeRecall30d: number;
  /** Observed lapse rate during Days 15..89 */
  lapseRate: number;
  /** Out-of-sample Log Loss on predicted vs true recall outcome (Days 15..89) */
  logLoss: number;
  /** Brier score on Days 15..89 */
  brier: number;
  /** Expected Calibration Error (10 bins) on Days 15..89 */
  ece: number;
  /** Total inference time across the episode in ms */
  inferenceMs: number;
  /** Optional trace of one highlighted card for visualization */
  sampleTrace?: CardTrajectoryPoint[];
}

export interface CardTrajectoryPoint {
  day: number;
  trueRecall: number;
  predRecall: number;
  reviewed: boolean;
  grade?: Grade;
  trueRecalled?: boolean;
  interference: number;
  absent: boolean;
}

/** Run one complete 90-day learning + 30-day delayed recall episode */
export async function runEpisode(
  suite: SuiteConfig,
  arm: SchedulerArm,
  seed: number,
  targetRetention: number,
  options?: { collectEvents?: ReviewEvent[]; traceCardId?: number }
): Promise<EpisodeMetrics> {
  const { profile, cards } = buildLearner(suite, seed);
  const u = rng(seed * 7919 + 17);
  const state = arm.createLearnerState(cards.length, cards, targetRetention);
  const fsrsTruthAlgo = new FSRS7Algorithm(profile.trueFsrsWeights, FSRS7_MODEL_BOUNDS);

  const dueDays = new Int32Array(cards.length).fill(-1);
  const introduced = new Uint8Array(cards.length);
  let nextNewCard = 0;

  let totalStudyMinutes = 0;
  let lessonMinutes = 0;
  let reviewMinutesTotal = 0;
  let reviewCount = 0;
  let lastSessionDay = -1;
  let inferenceMs = 0;

  // Evaluation accumulators (Days 15..89 so initial ramp-up doesn't dominate)
  let evalN = 0;
  let evalLogLoss = 0;
  let evalBrier = 0;
  let evalLapses = 0;
  let activeN = 0;
  let activeTrueSum = 0;
  const binPred = new Float64Array(10);
  const binTrue = new Float64Array(10);
  const binCount = new Int32Array(10);

  const trace: CardTrajectoryPoint[] | undefined = options?.traceCardId !== undefined ? [] : undefined;
  const traceId = options?.traceCardId ?? -1;

  for (let day = 0; day < suite.studyDays; day++) {
    // Periodic refit hook (e.g., FSRS-7 WASM fit on days 25, 50, 75)
    if (state.maybeRefit && (day === 35 || day === 65)) {
      await state.maybeRefit(day);
    }

    const absent = profile.absentDays.has(day);
    if (absent) {
      if (trace && traceId >= 0) {
        const c = cards[traceId]!;
        const interf = computeClusterInterference(cards, c, day, suite.interferenceTauDays, new Map());
        const rTrue = trueBaseRecall(c, day, profile, suite);
        const pPred = c.reps > 0 ? state.predictRecall(traceId, day, {
          day, cardId: traceId, cluster: c.cluster, dtDays: Math.max(0, day - c.lastReviewDay),
          scheduledDays: c.lastScheduledInterval, sameDay: false, sessionIndex: 0,
          daysSinceLastSession: lastSessionDay < 0 ? 1 : day - lastSessionDay,
          clusterInterference: interf, repsBefore: c.reps, lapsesBefore: c.lapses,
        }) : 0;
        trace.push({ day, trueRecall: rTrue, predRecall: pPred, reviewed: false, interference: interf, absent: true });
      }
      continue;
    }

    const daysSinceLastSession = lastSessionDay < 0 ? 1 : Math.max(1, day - lastSessionDay);
    const todayReviewedClusters = new Map<number, number>();
    let minutesToday = 0;
    let sessionIndex = 0;
    let tracedToday = false;

    // 1. Collect due cards, ordered by predicted retrievability (most urgent / at-risk first, matching Scry)
    const dueCandidates: { id: number; pred: number }[] = [];
    for (let i = 0; i < cards.length; i++) {
      if (introduced[i] && dueDays[i]! <= day) {
        const c = cards[i]!;
        const interf = computeClusterInterference(cards, c, day, suite.interferenceTauDays, todayReviewedClusters);
        const ctx: SchedulerContext = {
          day, cardId: i, cluster: c.cluster, dtDays: Math.max(0, day - c.lastReviewDay),
          scheduledDays: c.lastScheduledInterval, sameDay: false, sessionIndex,
          daysSinceLastSession, clusterInterference: interf, repsBefore: c.reps, lapsesBefore: c.lapses,
        };
        const t0 = performance.now();
        const pred = state.predictRecall(i, day, ctx);
        inferenceMs += performance.now() - t0;
        dueCandidates.push({ id: i, pred });
      }
    }
    // Sort by lowest predicted recall above 0.35 first (Scry's triage: save salvageable cards before dead ones)
    dueCandidates.sort((a, b) => {
      const aDead = a.pred < 0.35 ? 1 : 0;
      const bDead = b.pred < 0.35 ? 1 : 0;
      if (aDead !== bDead) return aDead - bDead;
      return a.pred - b.pred;
    });

    // Helper to execute one review on a card
    const doReview = (cardId: number, isFirst: boolean): void => {
      const c = cards[cardId]!;
      const dtDays = isFirst ? 0 : Math.max(0, day - c.lastReviewDay);
      const interf = computeClusterInterference(cards, c, day, suite.interferenceTauDays, todayReviewedClusters);
      const fatigue = Math.max(0, (sessionIndex - 16) / 28);
      const rust = daysSinceLastSession >= 3 && sessionIndex < 8
        ? Math.log(1 + daysSinceLastSession / 3) * (1 - sessionIndex / 8)
        : 0;

      const ctx: SchedulerContext = {
        day, cardId, cluster: c.cluster, dtDays, scheduledDays: c.lastScheduledInterval,
        sameDay: false, sessionIndex, daysSinceLastSession, clusterInterference: interf,
        repsBefore: c.reps, lapsesBefore: c.lapses,
      };

      const t0 = performance.now();
      const predProb = isFirst ? 0.88 : Math.min(0.995, Math.max(0.005, state.predictRecall(cardId, day, ctx)));
      inferenceMs += performance.now() - t0;

      let trueProb: number;
      if (isFirst) {
        // Immediate recall right after lesson
        const initLogit = 2.05 - 0.55 * (c.difficulty - 1) - suite.interferenceStrength * 0.4 * interf * profile.interferenceSens - suite.fatigueStrength * 0.5 * fatigue;
        trueProb = sigmoid(initLogit);
      } else {
        const baseR = trueBaseRecall(c, day, profile, suite);
        if (suite.pureFsrs7GroundTruth) {
          trueProb = baseR;
        } else {
          const adjLogit = logit(baseR)
            - suite.interferenceStrength * profile.interferenceSens * interf
            - suite.fatigueStrength * fatigue
            - suite.rustStrength * rust;
          trueProb = sigmoid(adjLogit);
        }
      }

      // Draw continuous fluency z and true recall outcome
      const trueRecalled = u() < trueProb;
      const fluency = trueRecalled
        ? Math.max(0.05, trueProb + 0.12 * randn(u))
        : Math.max(0.01, trueProb * 0.35 + 0.08 * randn(u));
      const hardRecall = trueRecalled && fluency < 0.72;

      // Response latency grounded in Scry pace.ts (6s crisp .. 32s slow/struggling)
      const baseResp = c.kind === 'concept' ? 14 : c.kind === 'fact' ? 10 : 8;
      const fluencyDelay = trueRecalled ? (1 - Math.min(1, fluency)) * 16 : 12 + u() * 10;
      const responseSec = Math.min(45, Math.max(3.5, (baseResp + fluencyDelay + randn(u) * 2.2) * profile.paceScale));

      // Observed grade with false pass / false miss noise
      let grade: Grade;
      if (trueRecalled) {
        if (u() < suite.falseMissProb) {
          grade = 1;
        } else if (hardRecall) {
          // Under noisy self-grading, shaky recalls often get inflated to GOOD
          grade = u() < suite.falsePassProb * 1.4 ? 3 : 2;
        } else {
          grade = 3;
        }
      } else {
        // True lapse: under noisy self-grading, learner may optimistically hit GOOD or HARD
        if (u() < suite.falsePassProb) {
          grade = u() < 0.65 ? 3 : 2;
        } else {
          grade = 1;
        }
      }

      // Accumulate evaluation metrics (non-first reviews, Days 15..89)
      if (!isFirst && day >= 15) {
        const y = trueRecalled ? 1 : 0;
        const p = Math.min(1 - 1e-6, Math.max(1e-6, predProb));
        evalLogLoss += -(y * Math.log(p) + (1 - y) * Math.log(1 - p));
        evalBrier += (p - y) * (p - y);
        if (!trueRecalled) evalLapses += 1;
        const b = Math.min(9, Math.floor(p * 10));
        binPred[b] = binPred[b]! + p;
        binTrue[b] = binTrue[b]! + y;
        binCount[b] = binCount[b]! + 1;
        evalN += 1;
      }
      if (!isFirst && day >= 60) {
        activeTrueSum += trueProb;
        activeN += 1;
      }

      const ev: ReviewEvent = {
        day,
        cardId,
        cluster: c.cluster,
        dtDays,
        scheduledDays: c.lastScheduledInterval,
        grade,
        trueRecalled,
        trueProb,
        sameDay: false,
        responseSec,
        sessionIndex,
        daysSinceLastSession,
        clusterInterference: interf,
        repsBefore: c.reps,
        lapsesBefore: c.lapses,
      };
      if (options?.collectEvents) options.collectEvents.push(ev);

      if (trace && cardId === traceId) {
        trace.push({
          day,
          trueRecall: trueProb,
          predRecall: predProb,
          reviewed: true,
          grade,
          trueRecalled,
          interference: interf,
          absent: false,
        });
        tracedToday = true;
      }

      // Study time: lesson (if first) + review + same-day relearning retry if observed miss
      let addedMin = reviewMinutes(c.kind, responseSec, profile.paceScale, grade === 1);
      if (isFirst) {
        const lMin = learnMinutes(c.kind, profile.paceScale);
        lessonMinutes += lMin;
        totalStudyMinutes += lMin;
      }
      if (grade === 1) {
        // Scry re-asks missed cards later in the same session until cleared
        addedMin += reviewMinutes(c.kind, Math.max(6, responseSec * 0.65), profile.paceScale, false);
      }
      reviewMinutesTotal += addedMin;
      totalStudyMinutes += addedMin;
      minutesToday += addedMin;
      reviewCount += 1;
      sessionIndex += 1;

      if (c.cluster >= 0) {
        todayReviewedClusters.set(c.cluster, (todayReviewedClusters.get(c.cluster) ?? 0) + 1);
      }

      // Update TRUE latent memory (crucially uses trueRecalled, NOT noisy observed grade!)
      updateTrueMemory(c, day, trueRecalled, hardRecall, interf, fatigue, profile, suite, fsrsTruthAlgo);

      // Update SCHEDULER state (uses ONLY observed event — never sees trueRecalled!)
      const t1 = performance.now();
      const rawNextInterval = state.observe(ev);
      inferenceMs += performance.now() - t1;

      const clampedInterval = Math.max(1, Math.min(365, Math.round(rawNextInterval)));
      let nextDue = day + clampedInterval;
      if (state.disperseDue) {
        nextDue = state.disperseDue(cardId, nextDue, cards, dueDays);
      }
      c.lastScheduledInterval = Math.max(1, nextDue - day);
      dueDays[cardId] = nextDue;
    };

    // Execute due reviews within daily cap
    for (const cand of dueCandidates) {
      if (minutesToday >= suite.dailyCapMinutes) break;
      doReview(cand.id, false);
    }

    // Introduce new cards steadily during Days 0..24 so every arm completes the 60-card curriculum
    const newQuota = day < 15 ? 5 : 4;
    let introducedToday = 0;
    while (nextNewCard < cards.length && introducedToday < newQuota && minutesToday < suite.dailyCapMinutes) {
      const cid = nextNewCard++;
      introduced[cid] = 1;
      doReview(cid, true);
      introducedToday += 1;
    }

    if (trace && traceId >= 0 && !tracedToday) {
      const c = cards[traceId]!;
      const interf = computeClusterInterference(cards, c, day, suite.interferenceTauDays, todayReviewedClusters);
      const rTrue = trueBaseRecall(c, day, profile, suite);
      const pPred = c.reps > 0 ? state.predictRecall(traceId, day, {
        day, cardId: traceId, cluster: c.cluster, dtDays: Math.max(0, day - c.lastReviewDay),
        scheduledDays: c.lastScheduledInterval, sameDay: false, sessionIndex: 0,
        daysSinceLastSession, clusterInterference: interf, repsBefore: c.reps, lapsesBefore: c.lapses,
      }) : 0;
      trace.push({ day, trueRecall: rTrue, predRecall: pPred, reviewed: false, interference: interf, absent: false });
    }

    lastSessionDay = day;
  }

  // Final 30-day delayed recall probe at Day (studyDays + delayDays) with ZERO intermediate reviews!
  const probeDay = suite.studyDays + suite.delayDays;
  let delayedSum = 0;
  let above90 = 0;
  for (const c of cards) {
    const r = trueBaseRecall(c, probeDay, profile, suite);
    delayedSum += r;
    if (r >= 0.90) above90 += 1;
  }
  const delayedRecall30d = delayedSum / cards.length;
  const cardsAbove90At30d = above90 / cards.length;

  let ece = 0;
  if (evalN > 0) {
    for (let b = 0; b < 10; b++) {
      if (binCount[b]! > 0) {
        ece += (binCount[b]! / evalN) * Math.abs(binPred[b]! / binCount[b]! - binTrue[b]! / binCount[b]!);
      }
    }
  }

  return {
    seed,
    suite: suite.id,
    armId: arm.id,
    targetRetention,
    totalStudyMinutes,
    reviewCount,
    lessonMinutes,
    reviewMinutes: reviewMinutesTotal,
    delayedRecall30d,
    cardsAbove90At30d,
    activeRecall30d: activeN > 0 ? activeTrueSum / activeN : delayedRecall30d,
    lapseRate: evalN > 0 ? evalLapses / evalN : 0,
    logLoss: evalN > 0 ? evalLogLoss / evalN : 0,
    brier: evalN > 0 ? evalBrier / evalN : 0,
    ece,
    inferenceMs,
    ...(trace ? { sampleTrace: trace } : {}),
  };
}
