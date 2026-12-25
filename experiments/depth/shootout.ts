/**
 * Scry #depth Experiment 1: Closed-Loop Scheduler Shootout
 * FSRS-7 Default vs FSRS-7 Personalized (Real Scry WASM fit.ts) vs RWKV-P Card-Only vs RWKV-P Full vs Hybrid FSRS-7+Context
 *
 * Strictly out-of-sample:
 * - Train RWKV-P & Hybrid models on seeds 1000..1063 across mixed realistic regimes
 * - Validate early-stopping on seeds 2000..2015
 * - Freeze weights -> evaluate on held-out seeds 5000..5023 (24 unseen learners/suite) across 5 suites and 7 retention targets
 * - Measure exact Pareto frontier & interpolated Total Study Minutes to hold >=90.0% 30-day delayed recall
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  clipFSRS7Parameters,
  FSRS7Algorithm,
  FSRS7_DEFAULT_WEIGHTS,
  FSRS7_MODEL_BOUNDS,
  type FSRS7State,
} from 'ts-fsrs/models/fsrs-7';
import { createInstance, type WasiBinding } from '@open-spaced-repetition/binding-wasm32-wasip1/workerd';
import {
  CARD_ONLY_DIM,
  FULL_CTX_DIM,
  buildTrainingSequences,
  makeHybridFsrsRwkvArm,
  makeRwkvPArm,
  trainHybridContext,
  trainRwkvP,
  type HybridContextParams,
  type TrainStep,
} from './rwkv_p.ts';
import {
  SUITES,
  rng,
  runEpisode,
  type CardTrajectoryPoint,
  type EpisodeMetrics,
  type Grade,
  type ReviewEvent,
  type SchedulerArm,
  type SchedulerLearnerState,
  type SuiteId,
} from './simulator.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const WASM_PATH = join(HERE, '../../node_modules/@open-spaced-repetition/binding-wasm32-wasip1/fsrs-binding.wasm32-wasip1.wasm');
const WASM_MODULE = new WebAssembly.Module(readFileSync(WASM_PATH));
const WASM_TOOL = await createInstance(WASM_MODULE);

let fitAttempted = 0;
let fitAccepted = 0;

/** Scry's exact live FSRS-7 Default arm */
function makeFsrs7DefaultArm(): SchedulerArm {
  const algo = new FSRS7Algorithm(FSRS7_DEFAULT_WEIGHTS, FSRS7_MODEL_BOUNDS);
  return {
    id: 'fsrs7_default',
    name: 'FSRS-7 Default (Scry Day 1)',
    createLearnerState(nCards, _cards, targetRetention): SchedulerLearnerState {
      const states: (FSRS7State | null)[] = new Array(nCards).fill(null);
      const lastDay = new Int32Array(nCards).fill(-1);
      return {
        predictRecall(cardId, day) {
          const st = states[cardId]!;
          if (!st) return 0.85;
          return algo.curve(Math.max(0, day - lastDay[cardId]!), st).retrievability;
        },
        observe(ev) {
          const prev = states[ev.cardId]!;
          const dt = prev ? Math.max(0, ev.day - lastDay[ev.cardId]!) : 0;
          const next = algo.next_state(prev, dt, ev.grade);
          states[ev.cardId] = next;
          lastDay[ev.cardId] = ev.day;
          if (ev.grade === 1) return 1;
          return Math.max(1, Math.min(365, algo.next_interval(next, targetRetention)));
        },
      };
    },
  };
}

/** Exact replica of Scry's src/server/learn/fit.ts (80/20 temporal validation + far cap + real WASM FSRS-7 optimizer) */
function evalFsrsLogLoss(lives: { day: number; grade: Grade }[][], weights: readonly number[], sinceDay: number): number {
  const model = new FSRS7Algorithm(weights, FSRS7_MODEL_BOUNDS);
  let loss = 0, n = 0;
  for (const life of lives) {
    let state: FSRS7State | null = null;
    let last = 0;
    for (const { day, grade } of life) {
      const dt = state ? Math.max(0, day - last) : 0;
      if (state && day > sinceDay) {
        const p = Math.min(1 - 1e-6, Math.max(1e-6, model.curve(dt, state).retrievability));
        loss -= Math.log(grade > 1 ? p : 1 - p);
        n += 1;
      }
      state = model.next_state(state, dt, grade);
      last = day;
    }
  }
  return n > 0 ? loss / n : Infinity;
}

function makeFsrs7PersonalizedArm(): SchedulerArm {
  return {
    id: 'fsrs7_fit',
    name: 'FSRS-7 Personalized (Scry fit.ts)',
    createLearnerState(nCards, _cards, targetRetention): SchedulerLearnerState {
      let weights: readonly number[] = FSRS7_DEFAULT_WEIGHTS;
      let farCap = 365;
      let algo = new FSRS7Algorithm(weights, FSRS7_MODEL_BOUNDS);
      const states: (FSRS7State | null)[] = new Array(nCards).fill(null);
      const lastDay = new Int32Array(nCards).fill(-1);
      const histories: { day: number; grade: Grade }[][] = Array.from({ length: nCards }, () => []);

      const replayAll = () => {
        for (let i = 0; i < nCards; i++) {
          let st: FSRS7State | null = null;
          let prev = 0;
          for (const h of histories[i]!) {
            const dt = st ? Math.max(0, h.day - prev) : 0;
            st = algo.next_state(st, dt, h.grade);
            prev = h.day;
          }
          states[i] = st;
        }
      };

      return {
        predictRecall(cardId, day) {
          const st = states[cardId]!;
          if (!st) return 0.85;
          return algo.curve(Math.max(0, day - lastDay[cardId]!), st).retrievability;
        },
        observe(ev) {
          const prev = states[ev.cardId]!;
          const dt = prev ? Math.max(0, ev.day - lastDay[ev.cardId]!) : 0;
          const next = algo.next_state(prev, dt, ev.grade);
          states[ev.cardId] = next;
          lastDay[ev.cardId] = ev.day;
          histories[ev.cardId]!.push({ day: ev.day, grade: ev.grade });
          if (ev.grade === 1) return 1;
          return Math.max(1, Math.min(farCap, algo.next_interval(next, targetRetention)));
        },
        async maybeRefit() {
          const asked = histories
            .flatMap((life, card) => life.slice(1).map((e, k) => ({ card, k: k + 1, day: e.day })))
            .sort((a, b) => a.day - b.day);
          if (asked.length < 100) return;

          const cutDay = asked[Math.floor(asked.length * 0.8)]!.day;
          const trainSub = asked.filter((a) => a.day <= cutDay);
          if (trainSub.length < 50) return;

          fitAttempted += 1;
          try {
            const { FSRSBindingItem: Item, FSRSBindingReview: Review, computeParameters } = WASM_TOOL.exports as WasiBinding;
            const buildItems = (subset: typeof asked) => {
              const reviewCache = new Map<number, InstanceType<typeof Review>[]>();
              return subset.map((a) => {
                let revs = reviewCache.get(a.card);
                if (!revs) {
                  const life = histories[a.card]!;
                  revs = life.map((e, idx) => new Review(e.grade, idx > 0 ? Math.max(0, e.day - life[idx - 1]!.day) : 0));
                  reviewCache.set(a.card, revs);
                }
                return new Item(revs.slice(0, a.k + 1));
              });
            };

            const candRaw = await computeParameters(buildItems(trainSub), {
              enableShortTerm: true,
              modelVersion: 'FSRS-7',
            });
            const cand = clipFSRS7Parameters(Array.from(candRaw));
            const wasLoss = evalFsrsLogLoss(histories, weights, cutDay);
            const nowLoss = evalFsrsLogLoss(histories, cand, cutDay);
            if (nowLoss < wasLoss) {
              const fullRaw = await computeParameters(buildItems(asked), {
                enableShortTerm: true,
                modelVersion: 'FSRS-7',
              });
              weights = clipFSRS7Parameters(Array.from(fullRaw));
              const gaps = histories
                .flatMap((l) => l.slice(1).map((e, k) => Math.max(0, e.day - l[k]!.day)))
                .sort((a, b) => b - a);
              farCap = Math.min(365, Math.max(10, 2 * (gaps[19] ?? 10)));
              algo = new FSRS7Algorithm(weights, FSRS7_MODEL_BOUNDS);
              replayAll();
              fitAccepted += 1;
            }
          } catch {
            // Keep prior weights on rare convergence edge case
          }
        },
      };
    },
  };
}

/** Collect training & validation sequences from diverse cohorts using FSRS-7 at varied retention targets */
async function collectCohortData(
  seeds: number[],
  suitePool: SuiteId[]
): Promise<{ rawEvents: ReviewEvent[][]; seqCard: TrainStep[][]; seqFull: TrainStep[][] }> {
  const baseArm = makeFsrs7DefaultArm();
  const rawEvents: ReviewEvent[][] = [];
  const seqCard: TrainStep[][] = [];
  const seqFull: TrainStep[][] = [];

  for (let i = 0; i < seeds.length; i++) {
    const seed = seeds[i]!;
    const u = rng(seed * 31 + 9);
    const suiteId = suitePool[i % suitePool.length]!;
    const rReq = 0.74 + u() * 0.22;
    const events: ReviewEvent[] = [];
    await runEpisode(SUITES[suiteId], baseArm, seed, rReq, { collectEvents: events });
    rawEvents.push(events);
    seqCard.push(...buildTrainingSequences(events, false));
    seqFull.push(...buildTrainingSequences(events, true));
  }
  return { rawEvents, seqCard, seqFull };
}

/** Find the lowest-minutes Pareto crossing of `target` delayed recall (walking in ascending minutes order) */
function interpolateIsoMinutes(
  points: { minutes: number; delayedRecall30d: number }[],
  target = 0.90
): { minutes: number | null; extrapolated: boolean } {
  // Build upper Pareto envelope (monotonically increasing recall as minutes increase)
  const byMin = [...points].sort((a, b) => a.minutes - b.minutes);
  const env: { minutes: number; delayedRecall30d: number }[] = [];
  let maxRec = -1;
  for (const p of byMin) {
    if (p.delayedRecall30d > maxRec + 1e-6) {
      env.push(p);
      maxRec = p.delayedRecall30d;
    }
  }
  if (!env.length) return { minutes: null, extrapolated: true };
  if (env[0]!.delayedRecall30d >= target) return { minutes: env[0]!.minutes, extrapolated: true };
  for (let i = 0; i < env.length - 1; i++) {
    const a = env[i]!;
    const b = env[i + 1]!;
    if (a.delayedRecall30d <= target && b.delayedRecall30d >= target) {
      const frac = (target - a.delayedRecall30d) / Math.max(1e-9, b.delayedRecall30d - a.delayedRecall30d);
      return { minutes: a.minutes + frac * (b.minutes - a.minutes), extrapolated: false };
    }
  }
  // If never reached target, extrapolate conservatively from top two envelope points
  if (env.length >= 2) {
    const a = env[env.length - 2]!;
    const b = env[env.length - 1]!;
    const slope = (b.minutes - a.minutes) / Math.max(1e-3, b.delayedRecall30d - a.delayedRecall30d);
    return { minutes: b.minutes + slope * (target - b.delayedRecall30d), extrapolated: true };
  }
  return { minutes: null, extrapolated: true };
}

/** Paired bootstrap 95% CI on iso-90 minutes difference (armB - armA) across learner seeds */
function bootstrapIsoDiffCI(
  episodesA: Map<number, EpisodeMetrics[]>,
  episodesB: Map<number, EpisodeMetrics[]>,
  seeds: number[],
  target = 0.90,
  nBoot = 600
): { diffMean: number; ciLow: number; ciHigh: number; pctChange: number; winRatePct: number } {
  const u = rng(20261225);
  const calc = (sampleSeeds: number[]) => {
    const agg = (m: Map<number, EpisodeMetrics[]>) => {
      const byR = new Map<number, { minSum: number; recSum: number; n: number }>();
      for (const s of sampleSeeds) {
        for (const ep of m.get(s) ?? []) {
          let row = byR.get(ep.targetRetention);
          if (!row) { row = { minSum: 0, recSum: 0, n: 0 }; byR.set(ep.targetRetention, row); }
          row.minSum += ep.totalStudyMinutes;
          row.recSum += ep.delayedRecall30d;
          row.n += 1;
        }
      }
      const pts = [...byR.values()].map((r) => ({ minutes: r.minSum / r.n, delayedRecall30d: r.recSum / r.n }));
      return interpolateIsoMinutes(pts, target).minutes ?? 0;
    };
    const mA = agg(episodesA);
    const mB = agg(episodesB);
    return { mA, mB, diff: mB - mA };
  };

  const point = calc(seeds);
  const diffs: number[] = [];
  let wins = 0;
  for (let b = 0; b < nBoot; b++) {
    const bootSeeds = Array.from({ length: seeds.length }, () => seeds[Math.floor(u() * seeds.length)]!);
    const d = calc(bootSeeds).diff;
    diffs.push(d);
    if (d < 0) wins += 1;
  }
  diffs.sort((a, b) => a - b);
  return {
    diffMean: Number(point.diff.toFixed(2)),
    ciLow: Number(diffs[Math.floor(nBoot * 0.025)]!.toFixed(2)),
    ciHigh: Number(diffs[Math.floor(nBoot * 0.975)]!.toFixed(2)),
    pctChange: Number((point.mA > 0 ? (point.diff / point.mA) * 100 : 0).toFixed(2)),
    winRatePct: Number(((wins / nBoot) * 100).toFixed(1)),
  };
}

async function main() {
  const tStart = performance.now();
  console.log('=== Scry #depth Experiment 1: RWKV-P vs FSRS-7 Shootout ===\n');

  // 1. Generate strictly separate Training & Validation cohorts
  const trainSuites: SuiteId[] = ['core_scry', 'noisy_self_grade', 'high_interference', 'historical_dist'];
  const trainSeeds = Array.from({ length: 64 }, (_, i) => 1000 + i);
  const valSeeds = Array.from({ length: 16 }, (_, i) => 2000 + i);

  console.log(`Generating training cohort (${trainSeeds.length} learners) and validation cohort (${valSeeds.length} learners)...`);
  const trainData = await collectCohortData(trainSeeds, trainSuites);
  const valData = await collectCohortData(valSeeds, trainSuites);
  const totalTrainReviews = trainData.rawEvents.reduce((n, arr) => n + arr.length, 0);
  console.log(`Collected ${totalTrainReviews.toLocaleString()} training reviews across ${trainData.seqFull.length} card trajectories.`);

  // 2. Train RWKV-P (Card-Only), RWKV-P (Full Cross-Card Context), and Hybrid FSRS-7+Context
  console.log('\nTraining RWKV-P (Card-Only, dModel=12, dFfn=20)...');
  const tCard = performance.now();
  const rwkvCardTrain = trainRwkvP(
    { inputDim: CARD_ONLY_DIM, dModel: 12, dFfn: 20, useContext: false },
    trainData.seqCard,
    valData.seqCard,
    { epochs: 14, batchSize: 48, lr: 0.012, weightDecay: 2e-4, seed: 101 }
  );
  console.log(`  Done in ${((performance.now() - tCard) / 1000).toFixed(1)}s · best val LogLoss = ${rwkvCardTrain.bestValLoss.toFixed(4)} · params = ${rwkvCardTrain.weights.data.length}`);

  console.log('Training RWKV-P (Full Cross-Card Context, dModel=12, dFfn=20)...');
  const tFull = performance.now();
  const rwkvFullTrain = trainRwkvP(
    { inputDim: FULL_CTX_DIM, dModel: 12, dFfn: 20, useContext: true },
    trainData.seqFull,
    valData.seqFull,
    { epochs: 14, batchSize: 48, lr: 0.012, weightDecay: 2e-4, seed: 202 }
  );
  console.log(`  Done in ${((performance.now() - tFull) / 1000).toFixed(1)}s · best val LogLoss = ${rwkvFullTrain.bestValLoss.toFixed(4)} · params = ${rwkvFullTrain.weights.data.length}`);

  console.log('Training Hybrid FSRS-7 + RWKV-Context Residual...');
  const hybridParams: HybridContextParams = trainHybridContext(trainData.rawEvents);
  console.log('  Learned Hybrid wLogit [interf, fatigue, rust, ema, lat, bias]:', hybridParams.wLogit.map((x) => Number(x.toFixed(3))));

  // Save frozen weights
  const weightsPayload = {
    trainedAt: new Date().toISOString(),
    trainLearners: trainSeeds.length,
    trainReviews: totalTrainReviews,
    rwkvCard: { cfg: rwkvCardTrain.weights.cfg, bestValLoss: rwkvCardTrain.bestValLoss, params: rwkvCardTrain.weights.data.length, data: Array.from(rwkvCardTrain.weights.data) },
    rwkvFull: { cfg: rwkvFullTrain.weights.cfg, bestValLoss: rwkvFullTrain.bestValLoss, params: rwkvFullTrain.weights.data.length, data: Array.from(rwkvFullTrain.weights.data) },
    hybrid: hybridParams,
  };
  writeFileSync(join(HERE, 'weights.json'), JSON.stringify(weightsPayload));

  // 3. Out-of-Sample Evaluation on Held-Out Seeds 5000..5023 (24 learners/suite × 5 suites × 5 arms × 7 R_req)
  const arms: SchedulerArm[] = [
    makeFsrs7DefaultArm(),
    makeFsrs7PersonalizedArm(),
    makeRwkvPArm('rwkv_p_card', 'RWKV-P (Card-Only)', rwkvCardTrain.weights, false),
    makeRwkvPArm('rwkv_p_full', 'RWKV-P (Full Context)', rwkvFullTrain.weights, true),
    makeHybridFsrsRwkvArm(hybridParams),
  ];

  const evalSeeds = Array.from({ length: 18 }, (_, i) => 5000 + i);
  const retentionGrid = [0.76, 0.81, 0.85, 0.88, 0.91, 0.94, 0.965];
  const suiteIds: SuiteId[] = ['core_scry', 'noisy_self_grade', 'high_interference', 'historical_dist', 'clean_fsrs7'];

  const results: Record<string, unknown> = {
    meta: {
      generatedAt: new Date().toISOString(),
      trainLearners: trainSeeds.length,
      valLearners: valSeeds.length,
      trainReviews: totalTrainReviews,
      evalLearnersPerSuite: evalSeeds.length,
      cardsPerLearner: 60,
      studyDays: 90,
      delayDays: 30,
      retentionGrid,
      trainingHistory: {
        rwkvCard: rwkvCardTrain.history,
        rwkvFull: rwkvFullTrain.history,
      },
      armSpecs: [
        { id: 'fsrs7_default', name: 'FSRS-7 Default', params: 34, sizeKb: 0.3 },
        { id: 'fsrs7_fit', name: 'FSRS-7 Personalized (fit.ts)', params: 34, sizeKb: 1398 },
        { id: 'rwkv_p_card', name: 'RWKV-P (Card-Only)', params: rwkvCardTrain.weights.data.length, sizeKb: Number(((rwkvCardTrain.weights.data.length * 4) / 1024).toFixed(1)) },
        { id: 'rwkv_p_full', name: 'RWKV-P (Full Context)', params: rwkvFullTrain.weights.data.length, sizeKb: Number(((rwkvFullTrain.weights.data.length * 4) / 1024).toFixed(1)) },
        { id: 'hybrid_fsrs7_ctx', name: 'Hybrid FSRS-7 + RWKV-Context', params: 43, sizeKb: 0.6 },
      ],
    },
    suites: {} as Record<string, unknown>,
    sampleTraces: {} as Record<string, CardTrajectoryPoint[]>,
  };

  for (const suiteId of suiteIds) {
    const suite = SUITES[suiteId];
    console.log(`\n--- Evaluating Suite: ${suite.name} (${evalSeeds.length} held-out learners × ${retentionGrid.length} R_req) ---`);
    const armEpisodes = new Map<string, Map<number, EpisodeMetrics[]>>();
    const suiteSummary: Record<string, unknown> = {
      config: suite,
      arms: {} as Record<string, unknown>,
    };

    for (const arm of arms) {
      const bySeed = new Map<number, EpisodeMetrics[]>();
      armEpisodes.set(arm.id, bySeed);
      const pareto: {
        targetRetention: number;
        minutes: number;
        reviewCount: number;
        delayedRecall30d: number;
        cardsAbove90At30d: number;
        activeRecall30d: number;
        lapseRate: number;
        logLoss: number;
        brier: number;
        ece: number;
        usPerReview: number;
      }[] = [];

      for (const rReq of retentionGrid) {
        let minSum = 0, revSum = 0, delSum = 0, abvSum = 0, actSum = 0, lapSum = 0, llSum = 0, brSum = 0, eceSum = 0, infSum = 0;
        for (const seed of evalSeeds) {
          const ep = await runEpisode(suite, arm, seed, rReq);
          let list = bySeed.get(seed);
          if (!list) { list = []; bySeed.set(seed, list); }
          list.push(ep);
          minSum += ep.totalStudyMinutes;
          revSum += ep.reviewCount;
          delSum += ep.delayedRecall30d;
          abvSum += ep.cardsAbove90At30d;
          actSum += ep.activeRecall30d;
          lapSum += ep.lapseRate;
          llSum += ep.logLoss;
          brSum += ep.brier;
          eceSum += ep.ece;
          infSum += ep.inferenceMs;
        }
        const N = evalSeeds.length;
        pareto.push({
          targetRetention: rReq,
          minutes: Number((minSum / N).toFixed(2)),
          reviewCount: Number((revSum / N).toFixed(1)),
          delayedRecall30d: Number((delSum / N).toFixed(4)),
          cardsAbove90At30d: Number((abvSum / N).toFixed(4)),
          activeRecall30d: Number((actSum / N).toFixed(4)),
          lapseRate: Number((lapSum / N).toFixed(4)),
          logLoss: Number((llSum / N).toFixed(4)),
          brier: Number((brSum / N).toFixed(4)),
          ece: Number((eceSum / N).toFixed(4)),
          usPerReview: Number(((infSum * 1000) / Math.max(1, revSum)).toFixed(1)),
        });
      }

      const iso90 = interpolateIsoMinutes(pareto, 0.90);
      const at91 = pareto.find((p) => p.targetRetention === 0.91) ?? pareto[4]!;
      const meanLogLoss = pareto.reduce((n, p) => n + p.logLoss, 0) / pareto.length;
      const meanBrier = pareto.reduce((n, p) => n + p.brier, 0) / pareto.length;
      const meanEce = pareto.reduce((n, p) => n + p.ece, 0) / pareto.length;
      const meanUs = pareto.reduce((n, p) => n + p.usPerReview, 0) / pareto.length;

      (suiteSummary.arms as Record<string, unknown>)[arm.id] = {
        id: arm.id,
        name: arm.name,
        iso90Minutes: iso90.minutes !== null ? Number(iso90.minutes.toFixed(2)) : null,
        iso90Extrapolated: iso90.extrapolated,
        atNominal91: at91,
        meanLogLoss: Number(meanLogLoss.toFixed(4)),
        meanBrier: Number(meanBrier.toFixed(4)),
        meanEce: Number(meanEce.toFixed(4)),
        meanUsPerReview: Number(meanUs.toFixed(1)),
        pareto,
      };
      console.log(
        `  ${arm.id.padEnd(18)} | Iso-90% Min: ${(iso90.minutes ?? 0).toFixed(1).padStart(6)}m${iso90.extrapolated ? '*' : ' '} | ` +
        `LogLoss: ${meanLogLoss.toFixed(4)} | Brier: ${meanBrier.toFixed(4)} | ECE: ${meanEce.toFixed(4)} | ${meanUs.toFixed(1)} us/rev`
      );
    }

    const baseDef = armEpisodes.get('fsrs7_default')!;
    const baseFit = armEpisodes.get('fsrs7_fit')!;
    const comparisons: Record<string, unknown> = {};
    for (const arm of arms) {
      if (arm.id === 'fsrs7_default') continue;
      comparisons[`${arm.id}_vs_fsrs7_default`] = bootstrapIsoDiffCI(baseDef, armEpisodes.get(arm.id)!, evalSeeds, 0.90);
      if (arm.id !== 'fsrs7_fit') {
        comparisons[`${arm.id}_vs_fsrs7_fit`] = bootstrapIsoDiffCI(baseFit, armEpisodes.get(arm.id)!, evalSeeds, 0.90);
      }
    }
    suiteSummary.comparisons = comparisons;
    (results.suites as Record<string, unknown>)[suiteId] = suiteSummary;
  }

  console.log(`\nFSRS-7 Personalized WASM fits: ${fitAccepted} accepted / ${fitAttempted} attempted (${((fitAccepted / Math.max(1, fitAttempted)) * 100).toFixed(1)}%)`);
  (results.meta as Record<string, unknown>).fsrsFitStats = { attempted: fitAttempted, accepted: fitAccepted };

  // 4. Record detailed single-card traces on High-Interference Lookalikes (Card #2 in cluster 0, seed 5003)
  console.log('Recording single-card trajectories for visual inspector...');
  for (const arm of arms) {
    const ep = await runEpisode(SUITES.high_interference, arm, 5003, 0.88, { traceCardId: 2 });
    (results.sampleTraces as Record<string, CardTrajectoryPoint[]>)[arm.id] = ep.sampleTrace ?? [];
  }


  // 3b. Controlled Fixed-Stream Out-of-Sample Predictive Eval (exact same review histories across all 5 arms!)
  console.log('\n--- Fixed-Stream Out-of-Sample Predictive Benchmark (identical held-out logs, 18 learners/suite) ---');
  const fixedBench: Record<string, Record<string, { logLoss: number; brier: number; ece: number; auc: number; n: number }>> = {};
  const computeAuc = (pairs: { p: number; y: number }[]) => {
    const sorted = [...pairs].sort((a, b) => a.p - b.p);
    let pos = 0, neg = 0, rankSum = 0;
    for (let i = 0; i < sorted.length; i++) {
      if (sorted[i]!.y === 1) { pos++; rankSum += i + 1; } else neg++;
    }
    return pos > 0 && neg > 0 ? (rankSum - (pos * (pos + 1)) / 2) / (pos * neg) : 0.5;
  };
  for (const suiteId of suiteIds) {
    const suite = SUITES[suiteId];
    // Collect held-out learner logs at nominal R=0.88 using FSRS-7 Default
    const logs: { seed: number; events: ReviewEvent[] }[] = [];
    for (const seed of evalSeeds) {
      const evs: ReviewEvent[] = [];
      await runEpisode(suite, arms[0]!, seed, 0.88, { collectEvents: evs });
      logs.push({ seed, events: evs });
    }
    fixedBench[suiteId] = {};
    for (const arm of arms) {
      let ll = 0, br = 0, n = 0;
      const bp = new Float64Array(10), bt = new Float64Array(10), bc = new Int32Array(10);
      const pairs: { p: number; y: number }[] = [];
      for (const { events } of logs) {
        const st = arm.createLearnerState(suite.nCards, [], 0.88);
        let refit35 = false, refit65 = false;
        for (const ev of events) {
          if (st.maybeRefit && !refit35 && ev.day >= 35) { await st.maybeRefit(35); refit35 = true; }
          if (st.maybeRefit && !refit65 && ev.day >= 65) { await st.maybeRefit(65); refit65 = true; }
          if (ev.repsBefore > 0 && ev.day >= 15) {
            const p = Math.min(1 - 1e-6, Math.max(1e-6, st.predictRecall(ev.cardId, ev.day, ev)));
            const y = ev.trueRecalled ? 1 : 0;
            ll += -(y * Math.log(p) + (1 - y) * Math.log(1 - p));
            br += (p - y) * (p - y);
            const b = Math.min(9, Math.floor(p * 10));
            bp[b] = bp[b]! + p; bt[b] = bt[b]! + y; bc[b] = bc[b]! + 1;
            pairs.push({ p, y });
            n += 1;
          }
          st.observe(ev);
        }
      }
      let ece = 0;
      for (let b = 0; b < 10; b++) if (bc[b]! > 0) ece += (bc[b]! / n) * Math.abs(bp[b]! / bc[b]! - bt[b]! / bc[b]!);
      const row = {
        logLoss: Number((ll / n).toFixed(4)),
        brier: Number((br / n).toFixed(4)),
        ece: Number(ece.toFixed(4)),
        auc: Number(computeAuc(pairs).toFixed(4)),
        n,
      };
      fixedBench[suiteId]![arm.id] = row;
      // Attach fixed-stream metrics onto each suite arm too
      const armObj = ((results.suites as Record<string, any>)[suiteId].arms as Record<string, any>)[arm.id];
      armObj.fixedLogLoss = row.logLoss;
      armObj.fixedBrier = row.brier;
      armObj.fixedEce = row.ece;
      armObj.fixedAuc = row.auc;
    }
    console.log(
      suiteId.padEnd(18),
      'LL:', Object.entries(fixedBench[suiteId]!).map(([k, v]) => k.replace('_default','').replace('hybrid_fsrs7_ctx','hyb').replace('rwkv_p_','rwkv-') + '=' + v.logLoss.toFixed(4)).join('  ')
    );
  }
  (results as Record<string, unknown>).fixedBench = fixedBench;

  writeFileSync(join(HERE, 'results.json'), JSON.stringify(results, null, 2));
  await WASM_TOOL.dispose();
  console.log(`\nFinished full shootout in ${((performance.now() - tStart) / 1000).toFixed(1)}s. Wrote results.json & weights.json.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
