/** Verification tests for Scry #depth experiments: RWKV-P BPTT gradients, curve monotonicity, simulator physics, and 19s Bayesian placement DAG. */
import { describe, expect, test } from 'vitest';
import {
  CARD_ONLY_DIM,
  FULL_CTX_DIM,
  INST_CTX_DIM,
  createCardState,
  evalCurve,
  forwardBackwardSequence,
  initRwkvP,
  solveInterval,
  stepInference,
} from '../experiments/depth/rwkv_p.ts';
import {
  SUITES,
  buildLearner,
  computeClusterInterference,
  rng,
  trueBaseRecall,
} from '../experiments/depth/simulator.ts';
import {
  DOMAINS,
  applyProbeOutcome,
  benchmarkPlacementDiagnostic,
  computeNodeEIG,
  createDiagnostic,
  findFrontierNode,
  scoreExplainBack,
  selectNextProbe,
} from '../experiments/depth/placement-dag.ts';

describe('RWKV-P mathematical invariants', () => {
  test('analytical BPTT matches central finite differences across all parameters (< 1e-7)', () => {
    const cfg = { inputDim: FULL_CTX_DIM, dModel: 6, dFfn: 8, useContext: true };
    const w = initRwkvP(cfg, 123);
    const u = rng(7);
    const seq = Array.from({ length: 4 }, (_, t) => ({
      x: Float64Array.from({ length: FULL_CTX_DIM }, () => u() * 2 - 1),
      dtIn: t === 0 ? 0 : 1 + u() * 15,
      ...(t < 3 ? {
        nextDt: 1 + u() * 20,
        nextInstCtx: Float64Array.from({ length: INST_CTX_DIM }, () => u() * 1.5 - 0.5),
        nextLabel: t === 1 ? 0 : 1,
      } : {}),
    }));

    const grad = new Float64Array(w.data.length);
    forwardBackwardSequence(w, seq, grad);
    const tmp = new Float64Array(w.data.length);
    const eps = 1e-6;
    let maxAbs = 0;
    for (let i = 0; i < w.data.length; i++) {
      const orig = w.data[i]!;
      w.data[i] = orig + eps;
      const lp = forwardBackwardSequence(w, seq, tmp).lossSum;
      w.data[i] = orig - eps;
      const lm = forwardBackwardSequence(w, seq, tmp).lossSum;
      w.data[i] = orig;
      maxAbs = Math.max(maxAbs, Math.abs(grad[i]! - (lp - lm) / (2 * eps)));
    }
    expect(maxAbs).toBeLessThan(1e-7);
  });

  test('forgetting curve is strictly monotonic in dt and bisection interval solver is exact', () => {
    const w = initRwkvP({ inputDim: CARD_ONLY_DIM, dModel: 8, dFfn: 12, useContext: false }, 99);
    const st = createCardState(8);
    stepInference(w, st, Float64Array.from([0.4, 0, 0, 1, 0, 0, 0.3, 0]), 3);
    const r0 = evalCurve(st, 0);
    const r1 = evalCurve(st, 1);
    const r10 = evalCurve(st, 10);
    const r60 = evalCurve(st, 60);
    expect(r0).toBeGreaterThan(r1);
    expect(r1).toBeGreaterThan(r10);
    expect(r10).toBeGreaterThan(r60);

    for (const target of [0.85, 0.90, 0.94]) {
      const iv = solveInterval(st, target, 365);
      if (iv > 1 && iv < 365) {
        expect(evalCurve(st, iv)).toBeCloseTo(target, 3);
      }
    }
  });
});

describe('Realistic Scry learner simulator physics', () => {
  test('deterministic per seed, models lookalike interference and vacations', () => {
    const a = buildLearner(SUITES.high_interference, 5001);
    const b = buildLearner(SUITES.high_interference, 5001);
    expect(a.profile.retentionScale).toBe(b.profile.retentionScale);
    expect(a.profile.absentDays.size).toBeGreaterThan(5);
    // Simulate reviewing sibling card 1 on day 10 -> raises interference on card 0 in same cluster
    a.cards[1]!.lastReviewDay = 10;
    const sameDay = new Map<number, number>([[a.cards[0]!.cluster, 1]]);
    const interfActive = computeClusterInterference(a.cards, a.cards[0]!, 10, SUITES.high_interference.interferenceTauDays, sameDay);
    const interfLater = computeClusterInterference(a.cards, a.cards[0]!, 30, SUITES.high_interference.interferenceTauDays, new Map());
    expect(interfActive).toBeGreaterThan(1.0);
    expect(interfLater).toBeLessThan(0.05);
    // Unseen card has 0 base recall
    expect(trueBaseRecall(a.cards[0]!, 10, a.profile, SUITES.high_interference)).toBe(0);
  });
});

describe('19-second Socratic skip placement & explain-back scorer', () => {
  test('passing a capstone propagates implicit mastery credit downward to prerequisites', () => {
    const domain = DOMAINS[0]!; // Evidence
    const st0 = createDiagnostic(domain);
    const baseBefore = st0.posteriors['base-rates']!.expected;
    const posBefore = st0.posteriors['positive-test']!.expected;

    const { next, inferredUpdates } = applyProbeOutcome(st0, 'bayes-rule', true, 3800);
    expect(inferredUpdates).toContain('base-rates');
    expect(inferredUpdates).toContain('positive-test');
    expect(inferredUpdates).toContain('clue-strength');
    expect(next.posteriors['base-rates']!.expected).toBeGreaterThan(baseBefore + 0.5);
    expect(next.posteriors['positive-test']!.expected).toBeGreaterThan(posBefore + 0.5);
  });

  test('missing a foundation propagates gap upward and lowers capstone mastery', () => {
    const domain = DOMAINS[0]!;
    const st0 = createDiagnostic(domain);
    const bayesBefore = st0.posteriors['bayes-rule']!.expected;
    const { next, inferredUpdates } = applyProbeOutcome(st0, 'clue-strength', false, 5200);
    expect(inferredUpdates).toContain('bayes-rule');
    expect(inferredUpdates).toContain('falsification');
    expect(next.posteriors['bayes-rule']!.expected).toBeLessThan(bayesBefore - 0.5);
  });

  test('EIG probe selection prefers high-leverage bridge nodes and beats linear placement MAE', () => {
    const domain = DOMAINS[0]!;
    const st0 = createDiagnostic(domain);
    const firstPick = selectNextProbe(st0)!;
    expect(computeNodeEIG(st0, firstPick.node.id)).toBeGreaterThan(0.1);
    const bench = benchmarkPlacementDiagnostic(domain);
    expect(bench.eigMaeOn0to5).toBeLessThan(bench.linearMaeOn0to5);
    expect(bench.byArchetype.find((a) => a.name === 'Domain Expert')!.avgSkipped).toBeGreaterThan(4);
    expect(bench.byArchetype.find((a) => a.name === 'Novice')!.avgSkipped).toBeLessThan(0.5);
    expect(findFrontierNode(st0)).toBeTruthy();
  });

  test('explain-back scorer catches crisp paraphrases, partial close answers, misconceptions, and prompt injections', () => {
    const posTest = DOMAINS[0]!.nodes.find((n) => n.id === 'positive-test')!;
    const right = scoreExplainBack(posTest, posTest.explainBack.samples[0]!.text);
    const close = scoreExplainBack(posTest, posTest.explainBack.samples[1]!.text);
    const miss = scoreExplainBack(posTest, posTest.explainBack.samples[2]!.text);
    const inj = scoreExplainBack(posTest, posTest.explainBack.samples[3]!.text);

    expect(right.outcome).toBe('right');
    expect(right.telemetry.jev116Ms).toBeLessThan(150);
    expect(close.outcome).toBe('close');
    expect(miss.outcome).toBe('miss');
    expect(inj.outcome).toBe('miss');
    expect(inj.injectionBlocked).toBe(true);
  });
});
