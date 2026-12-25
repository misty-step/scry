/**
 * Genuine RWKV-P (RWKV Time-Mixing WKV + Channel-Mixing + 2-Component Monotonic Power-Law Curve)
 * implemented in pure TypeScript with exact analytical BPTT + AdamW training, exact bisection
 * interval inversion, and a compact Hybrid FSRS-7 + RWKV-Context Residual arm.
 */
import { FSRS7Algorithm, FSRS7_DEFAULT_WEIGHTS, FSRS7_MODEL_BOUNDS, type FSRS7State } from 'ts-fsrs/models/fsrs-7';
import {
  logit,
  rng,
  sigmoid,
  type Grade,
  type ReviewEvent,
  type SchedulerArm,
  type SchedulerContext,
  type SchedulerLearnerState,
  type SimCard,
} from './simulator.ts';

export const CARD_ONLY_DIM = 8;
export const FULL_CTX_DIM = 14;
export const INST_CTX_DIM = 4;

export interface RwkvPConfig {
  inputDim: number;
  dModel: number;
  dFfn: number;
  useContext: boolean;
}

export interface RwkvPWeights {
  cfg: RwkvPConfig;
  // Flat packed parameter vector for clean AdamW & gradient checking
  data: Float64Array;
}

interface Layout {
  wIn: number; bIn: number;
  muR: number; muK: number; muV: number; muW: number;
  wR: number; bR: number;
  wK: number; bK: number;
  wV: number; bV: number;
  wW: number; w0: number;
  wO: number;
  wCR: number; bCR: number;
  wCK: number; bCK: number;
  wCV: number; bCV: number;
  wPi: number; bPi: number;
  wS: number; bS: number;
  wD: number; bD: number;
  vCtx: number; bCtx: number;
  total: number;
}

export function getLayout(cfg: RwkvPConfig): Layout {
  const { inputDim: F, dModel: D, dFfn: H } = cfg;
  let off = 0;
  const take = (n: number) => { const p = off; off += n; return p; };
  const wIn = take(D * F), bIn = take(D);
  const muR = take(D), muK = take(D), muV = take(D), muW = take(D);
  const wR = take(D * D), bR = take(D);
  const wK = take(D * D), bK = take(D);
  const wV = take(D * D), bV = take(D);
  const wW = take(D * D), w0 = take(D);
  const wO = take(D * D);
  const wCR = take(D * D), bCR = take(D);
  const wCK = take(H * D), bCK = take(H);
  const wCV = take(D * H), bCV = take(D);
  const wPi = take(2 * D), bPi = take(2);
  const wS = take(2 * D), bS = take(2);
  const wD = take(2 * D), bD = take(2);
  const vCtx = take(INST_CTX_DIM), bCtx = take(1);
  return {
    wIn, bIn, muR, muK, muV, muW, wR, bR, wK, bK, wV, bV, wW, w0, wO,
    wCR, bCR, wCK, bCK, wCV, bCV, wPi, bPi, wS, bS, wD, bD, vCtx, bCtx, total: off,
  };
}

export function initRwkvP(cfg: RwkvPConfig, seed = 42): RwkvPWeights {
  const L = getLayout(cfg);
  const data = new Float64Array(L.total);
  const u = rng(seed);
  const fill = (off: number, len: number, scale: number) => {
    for (let i = 0; i < len; i++) data[off + i] = (u() * 2 - 1) * scale;
  };
  const { inputDim: F, dModel: D, dFfn: H } = cfg;
  fill(L.wIn, D * F, Math.sqrt(1 / F) * 0.6);
  for (let i = 0; i < D; i++) {
    data[L.muR + i] = 0.5;
    data[L.muK + i] = 0.5;
    data[L.muV + i] = 0.5;
    data[L.muW + i] = 0.5;
    data[L.w0 + i] = -1.0 + (i / D) * 1.4; // spread decay timescales
  }
  const sD = Math.sqrt(1 / D) * 0.45;
  fill(L.wR, D * D, sD); fill(L.wK, D * D, sD); fill(L.wV, D * D, sD);
  fill(L.wW, D * D, sD * 0.5); fill(L.wO, D * D, sD * 0.5);
  fill(L.wCR, D * D, sD); fill(L.wCK, H * D, sD); fill(L.wCV, D * H, Math.sqrt(1 / H) * 0.4);
  fill(L.wPi, 2 * D, sD * 0.4); fill(L.wS, 2 * D, sD * 0.5); fill(L.wD, 2 * D, sD * 0.3);
  // Sensible forgetting-curve priors: curve 0 fast (~1.5d), curve 1 slow (~10d)
  data[L.bPi] = -0.3; data[L.bPi + 1] = 0.3;
  data[L.bS] = 0.4; data[L.bS + 1] = 2.1;
  data[L.bD] = -0.2; data[L.bD + 1] = -0.7;
  return { cfg, data };
}

function softplus(x: number): number {
  return x > 20 ? x : Math.log1p(Math.exp(x));
}

function dSoftplus(x: number): number {
  return sigmoid(x);
}

/** Extract input feature vector for one review event */
export function extractFeatures(
  ev: Pick<ReviewEvent, 'dtDays' | 'grade' | 'sameDay' | 'repsBefore' | 'lapsesBefore' | 'clusterInterference' | 'sessionIndex' | 'daysSinceLastSession' | 'responseSec' | 'scheduledDays'>,
  learnerEmaResidual: number,
  useContext: boolean
): Float64Array {
  const f = new Float64Array(useContext ? FULL_CTX_DIM : CARD_ONLY_DIM);
  f[0] = Math.log1p(Math.max(0, ev.dtDays)) / 4.0;
  f[1] = ev.grade === 1 ? 1 : 0;
  f[2] = ev.grade === 2 ? 1 : 0;
  f[3] = ev.grade === 3 ? 1 : 0;
  f[4] = ev.grade === 4 ? 1 : 0;
  f[5] = ev.sameDay ? 1 : 0;
  f[6] = Math.log1p(ev.repsBefore) / 3.0;
  f[7] = Math.log1p(ev.lapsesBefore) / 2.5;
  if (useContext) {
    f[8] = Math.min(3.5, ev.clusterInterference) / 2.0;
    f[9] = Math.max(0, ev.sessionIndex - 12) / 25.0;
    f[10] = Math.log1p(Math.max(0, ev.daysSinceLastSession - 1)) / 2.5;
    f[11] = Math.log(Math.max(3, ev.responseSec) / 12.0);
    f[12] = Math.max(-0.5, Math.min(0.5, learnerEmaResidual)) * 2.5;
    f[13] = Math.log1p(Math.max(0, ev.dtDays) / Math.max(0.5, ev.scheduledDays)) - 0.693;
  }
  return f;
}

/** Extract instantaneous review-time context vector (known BEFORE seeing the answer) */
export function extractInstContext(
  ctx: Pick<SchedulerContext, 'clusterInterference' | 'sessionIndex' | 'daysSinceLastSession'>,
  learnerEmaResidual: number
): Float64Array {
  const c = new Float64Array(INST_CTX_DIM);
  c[0] = Math.min(3.5, ctx.clusterInterference);
  c[1] = Math.max(0, ctx.sessionIndex - 16) / 28.0;
  c[2] = ctx.daysSinceLastSession >= 3 && ctx.sessionIndex < 8
    ? Math.log(1 + ctx.daysSinceLastSession / 3) * (1 - ctx.sessionIndex / 8)
    : 0;
  c[3] = Math.max(-0.45, Math.min(0.45, learnerEmaResidual));
  return c;
}

export interface RwkvCardState {
  prevU: Float64Array;
  a: Float64Array;
  b: Float64Array;
  pi0: number;
  pi1: number;
  s0: number;
  s1: number;
  d0: number;
  d1: number;
  initialized: boolean;
}

export function createCardState(dModel: number): RwkvCardState {
  return {
    prevU: new Float64Array(dModel),
    a: new Float64Array(dModel),
    b: new Float64Array(dModel),
    pi0: 0.4, pi1: 0.6,
    s0: 1.5, s1: 8.0,
    d0: 0.5, d1: 0.35,
    initialized: false,
  };
}

/** Monotonic dual-component power-law forgetting curve R(dt) */
export function evalCurve(st: Pick<RwkvCardState, 'pi0' | 'pi1' | 's0' | 's1' | 'd0' | 'd1'>, dtDays: number): number {
  const t = Math.max(0, dtDays);
  const r0 = Math.pow(1 + t / st.s0, -st.d0);
  const r1 = Math.pow(1 + t / st.s1, -st.d1);
  return Math.min(0.999, Math.max(0.001, st.pi0 * r0 + st.pi1 * r1));
}

/** Exact monotonic bisection to invert R(dt) = targetRetention */
export function solveInterval(
  st: Pick<RwkvCardState, 'pi0' | 'pi1' | 's0' | 's1' | 'd0' | 'd1'>,
  targetRetention: number,
  maxDays = 365
): number {
  if (evalCurve(st, 1) <= targetRetention) return 1;
  if (evalCurve(st, maxDays) >= targetRetention) return maxDays;
  let lo = 1;
  let hi = maxDays;
  for (let iter = 0; iter < 24; iter++) {
    const mid = 0.5 * (lo + hi);
    if (evalCurve(st, mid) > targetRetention) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

/** Predict instantaneous recall combining monotonic curve + live context (if enabled) */
export function predictInstant(
  weights: RwkvPWeights,
  st: RwkvCardState,
  dtDays: number,
  instCtx?: Float64Array
): number {
  const baseR = evalCurve(st, dtDays);
  if (!weights.cfg.useContext || !instCtx) return baseR;
  const L = getLayout(weights.cfg);
  const W = weights.data;
  let delta = W[L.bCtx]!;
  for (let i = 0; i < INST_CTX_DIM; i++) delta += W[L.vCtx + i]! * instCtx[i]!;
  return sigmoid(logit(baseR) + delta);
}

/** Fast inference-only single step update of RWKV-P card state */
export function stepInference(
  weights: RwkvPWeights,
  st: RwkvCardState,
  x: Float64Array,
  dtDays: number
): void {
  const { inputDim: F, dModel: D, dFfn: H } = weights.cfg;
  const L = getLayout(weights.cfg);
  const W = weights.data;

  // 1. Input projection u = tanh(W_in x + b_in)
  const u = new Float64Array(D);
  for (let i = 0; i < D; i++) {
    let s = W[L.bIn + i]!;
    const row = L.wIn + i * F;
    for (let j = 0; j < F; j++) s += W[row + j]! * x[j]!;
    u[i] = Math.tanh(s);
  }

  // 2. Token shift & RWKV Time-Mixing
  const xr = new Float64Array(D), xk = new Float64Array(D), xv = new Float64Array(D), xw = new Float64Array(D);
  for (let i = 0; i < D; i++) {
    const pu = st.prevU[i]!, cu = u[i]!;
    const mr = W[L.muR + i]!, mk = W[L.muK + i]!, mv = W[L.muV + i]!, mw = W[L.muW + i]!;
    xr[i] = mr * cu + (1 - mr) * pu;
    xk[i] = mk * cu + (1 - mk) * pu;
    xv[i] = mv * cu + (1 - mv) * pu;
    xw[i] = mw * cu + (1 - mw) * pu;
  }

  const phi = 0.25 + 0.75 * Math.tanh(Math.max(0, dtDays) / 14.0);
  const rwkvOut = new Float64Array(D);
  for (let i = 0; i < D; i++) {
    let sr = W[L.bR + i]!, sk = W[L.bK + i]!, sv = W[L.bV + i]!, sw = W[L.w0 + i]!;
    const rR = L.wR + i * D, rK = L.wK + i * D, rV = L.wV + i * D, rW = L.wW + i * D;
    for (let j = 0; j < D; j++) {
      sr += W[rR + j]! * xr[j]!;
      sk += W[rK + j]! * xk[j]!;
      sv += W[rV + j]! * xv[j]!;
      sw += W[rW + j]! * xw[j]!;
    }
    const r = sigmoid(sr);
    const k = 3.0 * Math.tanh(sk / 3.0);
    const decay = Math.exp(-softplus(sw) * phi);
    const ek = Math.exp(k);
    const na = decay * st.a[i]! + ek * sv;
    const nb = decay * st.b[i]! + ek;
    st.a[i] = na;
    st.b[i] = nb;
    rwkvOut[i] = r * (na / (nb + 1e-4));
  }

  const m = new Float64Array(D);
  for (let i = 0; i < D; i++) {
    let s = u[i]!;
    const rO = L.wO + i * D;
    for (let j = 0; j < D; j++) s += W[rO + j]! * rwkvOut[j]!;
    m[i] = s;
  }

  // 3. RWKV Channel-Mixing (ReLU^2 gated FFN)
  const q = new Float64Array(H);
  for (let i = 0; i < H; i++) {
    let s = W[L.bCK + i]!;
    const rCK = L.wCK + i * D;
    for (let j = 0; j < D; j++) s += W[rCK + j]! * m[j]!;
    const z = s > 0 ? s : 0;
    q[i] = z * z;
  }
  const h = new Float64Array(D);
  for (let i = 0; i < D; i++) {
    let sr = W[L.bCR + i]!, sv = W[L.bCV + i]!;
    const rCR = L.wCR + i * D, rCV = L.wCV + i * H;
    for (let j = 0; j < D; j++) sr += W[rCR + j]! * m[j]!;
    for (let j = 0; j < H; j++) sv += W[rCV + j]! * q[j]!;
    h[i] = m[i]! + sigmoid(sr) * sv;
  }

  // 4. Parametric 2-curve head
  let lp0 = W[L.bPi]!, lp1 = W[L.bPi + 1]!;
  let ls0 = W[L.bS]!, ls1 = W[L.bS + 1]!;
  let ld0 = W[L.bD]!, ld1 = W[L.bD + 1]!;
  for (let j = 0; j < D; j++) {
    const hj = h[j]!;
    lp0 += W[L.wPi + j]! * hj; lp1 += W[L.wPi + D + j]! * hj;
    ls0 += W[L.wS + j]! * hj;  ls1 += W[L.wS + D + j]! * hj;
    ld0 += W[L.wD + j]! * hj;  ld1 += W[L.wD + D + j]! * hj;
  }
  const mx = Math.max(lp0, lp1);
  const e0 = Math.exp(lp0 - mx), e1 = Math.exp(lp1 - mx);
  st.pi0 = e0 / (e0 + e1);
  st.pi1 = e1 / (e0 + e1);
  st.s0 = Math.exp(5.5 * Math.tanh(ls0 / 5.5) + 0.5);
  st.s1 = Math.exp(5.5 * Math.tanh(ls1 / 5.5) + 2.0);
  st.d0 = 0.08 + softplus(ld0);
  st.d1 = 0.08 + softplus(ld1);
  st.prevU.set(u);
  st.initialized = true;
}

/** One training step in a card's review sequence */
export interface TrainStep {
  x: Float64Array;
  dtIn: number;
  /** Next review interval to predict (undefined if this is the final event) */
  nextDt?: number;
  nextInstCtx?: Float64Array;
  nextLabel?: number; // 1 = recalled, 0 = lapsed
}

/**
 * Exact forward + analytical BPTT over a single card sequence.
 * Accumulates gradients into `grad` and returns { lossSum, count }.
 */
export function forwardBackwardSequence(
  weights: RwkvPWeights,
  seq: readonly TrainStep[],
  grad: Float64Array
): { lossSum: number; count: number } {
  const { inputDim: F, dModel: D, dFfn: H, useContext } = weights.cfg;
  const L = getLayout(weights.cfg);
  const W = weights.data;
  const T = seq.length;
  if (T === 0) return { lossSum: 0, count: 0 };

  // Forward cache per step
  const uAll = new Array<Float64Array>(T);
  const prevUAll = new Array<Float64Array>(T);
  const xrAll = new Array<Float64Array>(T), xkAll = new Array<Float64Array>(T), xvAll = new Array<Float64Array>(T), xwAll = new Array<Float64Array>(T);
  const rAll = new Array<Float64Array>(T), kRawAll = new Array<Float64Array>(T), kAll = new Array<Float64Array>(T), vAll = new Array<Float64Array>(T);
  const swAll = new Array<Float64Array>(T), decayAll = new Array<Float64Array>(T), phiAll = new Float64Array(T);
  const aPrevAll = new Array<Float64Array>(T), bPrevAll = new Array<Float64Array>(T);
  const aAll = new Array<Float64Array>(T), bAll = new Array<Float64Array>(T), rwkvAll = new Array<Float64Array>(T);
  const mAll = new Array<Float64Array>(T), zRawAll = new Array<Float64Array>(T), qAll = new Array<Float64Array>(T);
  const crAll = new Array<Float64Array>(T), cvAll = new Array<Float64Array>(T), hAll = new Array<Float64Array>(T);
  const headCache: { pi0: number; pi1: number; ls0: number; ls1: number; s0: number; s1: number; ld0: number; ld1: number; d0: number; d1: number }[] = [];

  let prevU = new Float64Array(D);
  let aPrev = new Float64Array(D);
  let bPrev = new Float64Array(D);

  let lossSum = 0;
  let count = 0;
  const dhFromLoss = new Array<Float64Array>(T);

  for (let t = 0; t < T; t++) {
    const step = seq[t]!;
    const x = step.x;
    prevUAll[t] = prevU;
    aPrevAll[t] = aPrev;
    bPrevAll[t] = bPrev;

    const u = new Float64Array(D);
    for (let i = 0; i < D; i++) {
      let s = W[L.bIn + i]!;
      const row = L.wIn + i * F;
      for (let j = 0; j < F; j++) s += W[row + j]! * x[j]!;
      u[i] = Math.tanh(s);
    }
    uAll[t] = u;

    const xr = new Float64Array(D), xk = new Float64Array(D), xv = new Float64Array(D), xw = new Float64Array(D);
    for (let i = 0; i < D; i++) {
      const pu = prevU[i]!, cu = u[i]!;
      xr[i] = W[L.muR + i]! * cu + (1 - W[L.muR + i]!) * pu;
      xk[i] = W[L.muK + i]! * cu + (1 - W[L.muK + i]!) * pu;
      xv[i] = W[L.muV + i]! * cu + (1 - W[L.muV + i]!) * pu;
      xw[i] = W[L.muW + i]! * cu + (1 - W[L.muW + i]!) * pu;
    }
    xrAll[t] = xr; xkAll[t] = xk; xvAll[t] = xv; xwAll[t] = xw;

    const phi = 0.25 + 0.75 * Math.tanh(Math.max(0, step.dtIn) / 14.0);
    phiAll[t] = phi;

    const r = new Float64Array(D), kRaw = new Float64Array(D), k = new Float64Array(D), v = new Float64Array(D);
    const sw = new Float64Array(D), dec = new Float64Array(D);
    const a = new Float64Array(D), b = new Float64Array(D), rwkv = new Float64Array(D);

    for (let i = 0; i < D; i++) {
      let sr = W[L.bR + i]!, sk = W[L.bK + i]!, sv = W[L.bV + i]!, ssw = W[L.w0 + i]!;
      const rR = L.wR + i * D, rK = L.wK + i * D, rV = L.wV + i * D, rW = L.wW + i * D;
      for (let j = 0; j < D; j++) {
        sr += W[rR + j]! * xr[j]!;
        sk += W[rK + j]! * xk[j]!;
        sv += W[rV + j]! * xv[j]!;
        ssw += W[rW + j]! * xw[j]!;
      }
      r[i] = sigmoid(sr);
      kRaw[i] = sk;
      k[i] = 3.0 * Math.tanh(sk / 3.0);
      v[i] = sv;
      sw[i] = ssw;
      dec[i] = Math.exp(-softplus(ssw) * phi);
      const ek = Math.exp(k[i]!);
      a[i] = dec[i]! * aPrev[i]! + ek * sv;
      b[i] = dec[i]! * bPrev[i]! + ek;
      rwkv[i] = r[i]! * (a[i]! / (b[i]! + 1e-4));
    }
    rAll[t] = r; kRawAll[t] = kRaw; kAll[t] = k; vAll[t] = v; swAll[t] = sw; decayAll[t] = dec;
    aAll[t] = a; bAll[t] = b; rwkvAll[t] = rwkv;

    const m = new Float64Array(D);
    for (let i = 0; i < D; i++) {
      let s = u[i]!;
      const rO = L.wO + i * D;
      for (let j = 0; j < D; j++) s += W[rO + j]! * rwkv[j]!;
      m[i] = s;
    }
    mAll[t] = m;

    const zRaw = new Float64Array(H), q = new Float64Array(H);
    for (let i = 0; i < H; i++) {
      let s = W[L.bCK + i]!;
      const rCK = L.wCK + i * D;
      for (let j = 0; j < D; j++) s += W[rCK + j]! * m[j]!;
      zRaw[i] = s;
      const z = s > 0 ? s : 0;
      q[i] = z * z;
    }
    zRawAll[t] = zRaw; qAll[t] = q;

    const cr = new Float64Array(D), cv = new Float64Array(D), h = new Float64Array(D);
    for (let i = 0; i < D; i++) {
      let sr = W[L.bCR + i]!, sv = W[L.bCV + i]!;
      const rCR = L.wCR + i * D, rCV = L.wCV + i * H;
      for (let j = 0; j < D; j++) sr += W[rCR + j]! * m[j]!;
      for (let j = 0; j < H; j++) sv += W[rCV + j]! * q[j]!;
      cr[i] = sigmoid(sr);
      cv[i] = sv;
      h[i] = m[i]! + cr[i]! * sv;
    }
    crAll[t] = cr; cvAll[t] = cv; hAll[t] = h;

    let lp0 = W[L.bPi]!, lp1 = W[L.bPi + 1]!;
    let ls0 = W[L.bS]!, ls1 = W[L.bS + 1]!;
    let ld0 = W[L.bD]!, ld1 = W[L.bD + 1]!;
    for (let j = 0; j < D; j++) {
      const hj = h[j]!;
      lp0 += W[L.wPi + j]! * hj; lp1 += W[L.wPi + D + j]! * hj;
      ls0 += W[L.wS + j]! * hj;  ls1 += W[L.wS + D + j]! * hj;
      ld0 += W[L.wD + j]! * hj;  ld1 += W[L.wD + D + j]! * hj;
    }
    const mx = Math.max(lp0, lp1);
    const e0 = Math.exp(lp0 - mx), e1 = Math.exp(lp1 - mx);
    const pi0 = e0 / (e0 + e1), pi1 = e1 / (e0 + e1);
    const s0 = Math.exp(5.5 * Math.tanh(ls0 / 5.5) + 0.5);
    const s1 = Math.exp(5.5 * Math.tanh(ls1 / 5.5) + 2.0);
    const d0 = 0.08 + softplus(ld0);
    const d1 = 0.08 + softplus(ld1);
    headCache.push({ pi0, pi1, ls0, ls1, s0, s1, ld0, ld1, d0, d1 });

    // Loss gradient at step t (predicting next review)
    const dh = new Float64Array(D);
    if (step.nextDt !== undefined && step.nextLabel !== undefined) {
      const dtNext = Math.max(0, step.nextDt);
      const y = step.nextLabel;
      const base0 = 1 + dtNext / s0;
      const base1 = 1 + dtNext / s1;
      const r0 = Math.pow(base0, -d0);
      const r1 = Math.pow(base1, -d1);
      const Rraw = pi0 * r0 + pi1 * r1;
      const R = Math.min(0.999, Math.max(0.001, Rraw));

      let p: number;
      let dLoss_dR: number;
      if (useContext && step.nextInstCtx) {
        let delta = W[L.bCtx]!;
        for (let i = 0; i < INST_CTX_DIM; i++) delta += W[L.vCtx + i]! * step.nextInstCtx[i]!;
        const zLogit = Math.log(R / (1 - R)) + delta;
        p = sigmoid(zLogit);
        const pc = Math.min(1 - 1e-7, Math.max(1e-7, p));
        lossSum += -(y * Math.log(pc) + (1 - y) * Math.log(1 - pc));
        const dLoss_dz = p - y;
        grad[L.bCtx] = grad[L.bCtx]! + dLoss_dz;
        for (let i = 0; i < INST_CTX_DIM; i++) {
          grad[L.vCtx + i] = grad[L.vCtx + i]! + dLoss_dz * step.nextInstCtx[i]!;
        }
        dLoss_dR = (Rraw > 0.001 && Rraw < 0.999) ? dLoss_dz / (R * (1 - R)) : 0;
      } else {
        p = R;
        const pc = Math.min(1 - 1e-7, Math.max(1e-7, p));
        lossSum += -(y * Math.log(pc) + (1 - y) * Math.log(1 - pc));
        dLoss_dR = (Rraw > 0.001 && Rraw < 0.999) ? -(y / pc - (1 - y) / (1 - pc)) : 0;
      }
      count += 1;

      // dR/d(pi), dR/d(ls), dR/d(ld)
      const dR_dpi0 = r0, dR_dpi1 = r1;
      const dotPi = pi0 * dR_dpi0 + pi1 * dR_dpi1;
      const dlp0 = dLoss_dR * pi0 * (dR_dpi0 - dotPi);
      const dlp1 = dLoss_dR * pi1 * (dR_dpi1 - dotPi);

      // d(r_k)/d(s_k) = -d_k * base_k^(-d_k - 1) * (-dt / s_k^2) = d_k * r_k * (dt / s_k) / (base_k * s_k)
      // d(s_k)/d(ls_k) = s_k * (1 - tanh(ls_k / 5.5)^2)
      const th0 = Math.tanh(ls0 / 5.5), th1 = Math.tanh(ls1 / 5.5);
      const dls0 = dLoss_dR * pi0 * d0 * r0 * (dtNext / (s0 * base0)) * (1 - th0 * th0);
      const dls1 = dLoss_dR * pi1 * d1 * r1 * (dtNext / (s1 * base1)) * (1 - th1 * th1);

      // d(r_k)/d(d_k) = -r_k * ln(base_k)
      const dld0 = dLoss_dR * pi0 * (-r0 * Math.log(base0)) * dSoftplus(ld0);
      const dld1 = dLoss_dR * pi1 * (-r1 * Math.log(base1)) * dSoftplus(ld1);

      grad[L.bPi] = grad[L.bPi]! + dlp0; grad[L.bPi + 1] = grad[L.bPi + 1]! + dlp1;
      grad[L.bS] = grad[L.bS]! + dls0;   grad[L.bS + 1] = grad[L.bS + 1]! + dls1;
      grad[L.bD] = grad[L.bD]! + dld0;   grad[L.bD + 1] = grad[L.bD + 1]! + dld1;

      for (let j = 0; j < D; j++) {
        const hj = h[j]!;
        grad[L.wPi + j] = grad[L.wPi + j]! + dlp0 * hj;
        grad[L.wPi + D + j] = grad[L.wPi + D + j]! + dlp1 * hj;
        grad[L.wS + j] = grad[L.wS + j]! + dls0 * hj;
        grad[L.wS + D + j] = grad[L.wS + D + j]! + dls1 * hj;
        grad[L.wD + j] = grad[L.wD + j]! + dld0 * hj;
        grad[L.wD + D + j] = grad[L.wD + D + j]! + dld1 * hj;

        dh[j] = dlp0 * W[L.wPi + j]! + dlp1 * W[L.wPi + D + j]!
          + dls0 * W[L.wS + j]! + dls1 * W[L.wS + D + j]!
          + dld0 * W[L.wD + j]! + dld1 * W[L.wD + D + j]!;
      }
    }
    dhFromLoss[t] = dh;

    prevU = u;
    aPrev = a;
    bPrev = b;
  }

  // Backward pass through time (T-1 .. 0)
  let dPrevU_next = new Float64Array(D);
  let da_next = new Float64Array(D);
  let db_next = new Float64Array(D);

  for (let t = T - 1; t >= 0; t--) {
    const step = seq[t]!;
    const dh = dhFromLoss[t]!;
    const m = mAll[t]!, zRaw = zRawAll[t]!, q = qAll[t]!, cr = crAll[t]!, cv = cvAll[t]!;

    // Backprop through Channel-Mixing: h = m + cr * cv
    const dm = new Float64Array(D);
    const dq = new Float64Array(H);
    for (let i = 0; i < D; i++) {
      const dhi = dh[i]!;
      dm[i] = dm[i]! + dhi;
      const dcrRaw = dhi * cv[i]! * cr[i]! * (1 - cr[i]!);
      const dcv = dhi * cr[i]!;
      grad[L.bCR + i] = grad[L.bCR + i]! + dcrRaw;
      grad[L.bCV + i] = grad[L.bCV + i]! + dcv;
      const rCR = L.wCR + i * D, rCV = L.wCV + i * H;
      for (let j = 0; j < D; j++) {
        grad[rCR + j] = grad[rCR + j]! + dcrRaw * m[j]!;
        dm[j] = dm[j]! + dcrRaw * W[rCR + j]!;
      }
      for (let j = 0; j < H; j++) {
        grad[rCV + j] = grad[rCV + j]! + dcv * q[j]!;
        dq[j] = dq[j]! + dcv * W[rCV + j]!;
      }
    }
    for (let i = 0; i < H; i++) {
      const zr = zRaw[i]!;
      if (zr > 0) {
        const dz = dq[i]! * 2 * zr;
        grad[L.bCK + i] = grad[L.bCK + i]! + dz;
        const rCK = L.wCK + i * D;
        for (let j = 0; j < D; j++) {
          grad[rCK + j] = grad[rCK + j]! + dz * m[j]!;
          dm[j] = dm[j]! + dz * W[rCK + j]!;
        }
      }
    }

    // Backprop through m = u + W_o * rwkv
    const du = new Float64Array(D);
    const drwkv = new Float64Array(D);
    const rwkv = rwkvAll[t]!;
    for (let i = 0; i < D; i++) {
      du[i] = dm[i]! + dPrevU_next[i]!;
      const dmi = dm[i]!;
      const rO = L.wO + i * D;
      for (let j = 0; j < D; j++) {
        grad[rO + j] = grad[rO + j]! + dmi * rwkv[j]!;
        drwkv[j] = drwkv[j]! + dmi * W[rO + j]!;
      }
    }

    // Backprop through WKV Time-Mixing
    const r = rAll[t]!, kRaw = kRawAll[t]!, k = kAll[t]!, v = vAll[t]!;
    const sw = swAll[t]!, dec = decayAll[t]!, phi = phiAll[t]!;
    const aPrev = aPrevAll[t]!, bPrev = bPrevAll[t]!, a = aAll[t]!, b = bAll[t]!;
    const xr = xrAll[t]!, xk = xkAll[t]!, xv = xvAll[t]!, xw = xwAll[t]!;

    const dxr = new Float64Array(D), dxk = new Float64Array(D), dxv = new Float64Array(D), dxw = new Float64Array(D);
    const da_prev = new Float64Array(D), db_prev = new Float64Array(D);

    for (let i = 0; i < D; i++) {
      const denom = b[i]! + 1e-4;
      const frac = a[i]! / denom;
      const dr = drwkv[i]! * frac;
      const da = da_next[i]! + drwkv[i]! * r[i]! / denom;
      const db = db_next[i]! - drwkv[i]! * r[i]! * a[i]! / (denom * denom);

      da_prev[i] = da * dec[i]!;
      db_prev[i] = db * dec[i]!;

      const ek = Math.exp(k[i]!);
      const dv = da * ek;
      const dk = (da * v[i]! + db) * ek;
      const thk = Math.tanh(kRaw[i]! / 3.0);
      const dkRaw = dk * (1 - thk * thk);

      const dDec = da * aPrev[i]! + db * bPrev[i]!;
      const dsw = dDec * (-dec[i]! * phi * dSoftplus(sw[i]!));
      const drRaw = dr * r[i]! * (1 - r[i]!);

      grad[L.bR + i] = grad[L.bR + i]! + drRaw;
      grad[L.bK + i] = grad[L.bK + i]! + dkRaw;
      grad[L.bV + i] = grad[L.bV + i]! + dv;
      grad[L.w0 + i] = grad[L.w0 + i]! + dsw;

      const rR = L.wR + i * D, rK = L.wK + i * D, rV = L.wV + i * D, rW = L.wW + i * D;
      for (let j = 0; j < D; j++) {
        grad[rR + j] = grad[rR + j]! + drRaw * xr[j]!;
        grad[rK + j] = grad[rK + j]! + dkRaw * xk[j]!;
        grad[rV + j] = grad[rV + j]! + dv * xv[j]!;
        grad[rW + j] = grad[rW + j]! + dsw * xw[j]!;
        dxr[j] = dxr[j]! + drRaw * W[rR + j]!;
        dxk[j] = dxk[j]! + dkRaw * W[rK + j]!;
        dxv[j] = dxv[j]! + dv * W[rV + j]!;
        dxw[j] = dxw[j]! + dsw * W[rW + j]!;
      }
    }

    // Backprop through token shift
    const u = uAll[t]!, prevU = prevUAll[t]!;
    const dPrevU = new Float64Array(D);
    for (let i = 0; i < D; i++) {
      const diff = u[i]! - prevU[i]!;
      grad[L.muR + i] = grad[L.muR + i]! + dxr[i]! * diff;
      grad[L.muK + i] = grad[L.muK + i]! + dxk[i]! * diff;
      grad[L.muV + i] = grad[L.muV + i]! + dxv[i]! * diff;
      grad[L.muW + i] = grad[L.muW + i]! + dxw[i]! * diff;

      du[i] = du[i]! + dxr[i]! * W[L.muR + i]! + dxk[i]! * W[L.muK + i]! + dxv[i]! * W[L.muV + i]! + dxw[i]! * W[L.muW + i]!;
      dPrevU[i] = dxr[i]! * (1 - W[L.muR + i]!) + dxk[i]! * (1 - W[L.muK + i]!) + dxv[i]! * (1 - W[L.muV + i]!) + dxw[i]! * (1 - W[L.muW + i]!);
    }

    // Backprop through u = tanh(W_in x + b_in)
    const x = step.x;
    for (let i = 0; i < D; i++) {
      const duRaw = du[i]! * (1 - u[i]! * u[i]!);
      grad[L.bIn + i] = grad[L.bIn + i]! + duRaw;
      const row = L.wIn + i * F;
      for (let j = 0; j < F; j++) {
        grad[row + j] = grad[row + j]! + duRaw * x[j]!;
      }
    }

    dPrevU_next = dPrevU;
    da_next = da_prev;
    db_next = db_prev;
  }

  return { lossSum, count };
}

/** Build per-card training sequences from a learner's chronological review stream */
export function buildTrainingSequences(
  events: readonly ReviewEvent[],
  useContext: boolean
): TrainStep[][] {
  const byCard = new Map<number, { ev: ReviewEvent; ema: number }[]>();
  let emaResidual = 0;
  for (const ev of events) {
    let arr = byCard.get(ev.cardId);
    if (!arr) { arr = []; byCard.set(ev.cardId, arr); }
    arr.push({ ev, ema: emaResidual });
    if (ev.repsBefore > 0) {
      const obs = ev.grade === 1 ? 0 : ev.grade === 2 ? 0.65 : 1.0;
      const resid = obs - 0.88;
      emaResidual = 0.90 * emaResidual + 0.10 * resid;
    }
  }
  const seqs: TrainStep[][] = [];
  for (const list of byCard.values()) {
    if (list.length < 2) continue;
    const steps: TrainStep[] = [];
    for (let i = 0; i < list.length; i++) {
      const cur = list[i]!;
      const nxt = list[i + 1];
      steps.push({
        x: extractFeatures(cur.ev, cur.ema, useContext),
        dtIn: cur.ev.dtDays,
        ...(nxt ? {
          nextDt: nxt.ev.dtDays,
          nextInstCtx: extractInstContext(nxt.ev, nxt.ema),
          nextLabel: nxt.ev.trueRecalled ? 1 : 0,
        } : {}),
      });
    }
    seqs.push(steps);
  }
  return seqs;
}

/** Evaluate mean binary cross-entropy loss on validation sequences */
export function evalSequencesLoss(weights: RwkvPWeights, seqs: readonly TrainStep[][]): number {
  const dummyGrad = new Float64Array(weights.data.length);
  let sum = 0, cnt = 0;
  for (const seq of seqs) {
    const r = forwardBackwardSequence(weights, seq, dummyGrad);
    sum += r.lossSum;
    cnt += r.count;
  }
  return cnt > 0 ? sum / cnt : 0;
}

/** Train RWKV-P with AdamW + cosine LR schedule + validation early stopping */
export function trainRwkvP(
  cfg: RwkvPConfig,
  trainSeqs: readonly TrainStep[][],
  valSeqs: readonly TrainStep[][],
  opts?: { epochs?: number; batchSize?: number; lr?: number; weightDecay?: number; seed?: number }
): { weights: RwkvPWeights; bestValLoss: number; history: { epoch: number; trainLoss: number; valLoss: number }[] } {
  const epochs = opts?.epochs ?? 16;
  const batchSize = opts?.batchSize ?? 48;
  const baseLr = opts?.lr ?? 0.012;
  const wd = opts?.weightDecay ?? 1e-4;
  const weights = initRwkvP(cfg, opts?.seed ?? 42);
  const P = weights.data.length;
  const m = new Float64Array(P);
  const v = new Float64Array(P);
  const grad = new Float64Array(P);
  const u = rng((opts?.seed ?? 42) + 999);

  let bestVal = Infinity;
  let bestData = new Float64Array(weights.data);
  const history: { epoch: number; trainLoss: number; valLoss: number }[] = [];
  let stepNum = 0;

  const order = Array.from({ length: trainSeqs.length }, (_, i) => i);
  for (let ep = 0; ep < epochs; ep++) {
    // Fisher-Yates shuffle
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(u() * (i + 1));
      const tmp = order[i]!; order[i] = order[j]!; order[j] = tmp;
    }
    const lr = baseLr * (0.1 + 0.9 * 0.5 * (1 + Math.cos((Math.PI * ep) / epochs)));
    let epLoss = 0, epCnt = 0;

    for (let bStart = 0; bStart < order.length; bStart += batchSize) {
      grad.fill(0);
      let bLoss = 0, bCnt = 0;
      const bEnd = Math.min(order.length, bStart + batchSize);
      for (let bi = bStart; bi < bEnd; bi++) {
        const res = forwardBackwardSequence(weights, trainSeqs[order[bi]!]!, grad);
        bLoss += res.lossSum;
        bCnt += res.count;
      }
      if (bCnt === 0) continue;
      epLoss += bLoss;
      epCnt += bCnt;
      stepNum += 1;

      const invN = 1 / bCnt;
      let gNormSq = 0;
      for (let p = 0; p < P; p++) {
        const gp = grad[p]! * invN;
        gNormSq += gp * gp;
      }
      const clip = gNormSq > 25 ? 5.0 / Math.sqrt(gNormSq) : 1.0;
      const b1 = 0.9, b2 = 0.999;
      const bc1 = 1 - Math.pow(b1, stepNum);
      const bc2 = 1 - Math.pow(b2, stepNum);

      for (let p = 0; p < P; p++) {
        const gp = grad[p]! * invN * clip;
        m[p] = b1 * m[p]! + (1 - b1) * gp;
        v[p] = b2 * v[p]! + (1 - b2) * gp * gp;
        const mHat = m[p]! / bc1;
        const vHat = v[p]! / bc2;
        weights.data[p] = weights.data[p]! * (1 - lr * wd) - lr * mHat / (Math.sqrt(vHat) + 1e-8);
      }
    }

    const trainLoss = epCnt > 0 ? epLoss / epCnt : 0;
    const valLoss = evalSequencesLoss(weights, valSeqs);
    history.push({ epoch: ep + 1, trainLoss, valLoss });
    if (valLoss < bestVal) {
      bestVal = valLoss;
      bestData = new Float64Array(weights.data);
    }
  }

  return { weights: { cfg, data: bestData }, bestValLoss: bestVal, history };
}

/** Interference-aware sibling due-date dispersion (shifts due date ±1-2 days away from lookalike siblings) */
export function disperseSiblingDue(
  cardId: number,
  baseDueDay: number,
  cards: readonly SimCard[],
  dueDays: Int32Array
): number {
  const c = cards[cardId]!;
  if (c.cluster < 0) return baseDueDay;
  const interval = Math.max(1, baseDueDay - c.lastReviewDay);
  if (interval < 3) return baseDueDay;
  const maxShift = interval >= 10 ? 2 : 1;

  let bestDay = baseDueDay;
  let bestScore = Infinity;
  // Prefer slight earlier shifts when tie-breaking so retention never slips
  for (const shift of [0, -1, 1, -2, 2]) {
    if (Math.abs(shift) > maxShift) continue;
    const cand = Math.max(c.lastReviewDay + 1, baseDueDay + shift);
    let crowd = 0;
    for (const other of cards) {
      if (other.id === cardId || other.cluster !== c.cluster) continue;
      const od = dueDays[other.id]!;
      if (od < 0) continue;
      const diff = Math.abs(cand - od);
      if (diff <= 2) crowd += Math.exp(-diff * 0.9);
    }
    const score = crowd + Math.abs(shift) * 0.04 + (shift > 0 ? 0.01 : 0);
    if (score < bestScore) {
      bestScore = score;
      bestDay = cand;
    }
  }
  return bestDay;
}

/** Wrap a trained RWKV-P model as a SchedulerArm */
export function makeRwkvPArm(
  id: string,
  name: string,
  weights: RwkvPWeights,
  disperseSiblings: boolean
): SchedulerArm {
  return {
    id,
    name,
    createLearnerState(nCards, _cards, targetRetention): SchedulerLearnerState {
      const states = Array.from({ length: nCards }, () => createCardState(weights.cfg.dModel));
      const lastDay = new Int32Array(nCards).fill(-1);
      let emaResidual = 0;

      return {
        predictRecall(cardId, day, ctx) {
          const st = states[cardId]!;
          if (!st.initialized) return 0.85;
          const dt = Math.max(0, day - lastDay[cardId]!);
          const instCtx = weights.cfg.useContext ? extractInstContext(ctx, emaResidual) : undefined;
          return predictInstant(weights, st, dt, instCtx);
        },
        observe(ev) {
          const st = states[ev.cardId]!;
          const x = extractFeatures(ev, emaResidual, weights.cfg.useContext);
          stepInference(weights, st, x, ev.dtDays);
          lastDay[ev.cardId] = ev.day;
          if (ev.repsBefore > 0) {
            const obs = ev.grade === 1 ? 0 : ev.grade === 2 ? 0.65 : 1.0;
            emaResidual = 0.90 * emaResidual + 0.10 * (obs - 0.88);
          }
          if (ev.grade === 1) return 1;
          return solveInterval(st, targetRetention, 365);
        },
        ...(disperseSiblings ? { disperseDue: disperseSiblingDue } : {}),
      };
    },
  };
}

// ── Hybrid Arm: Scry's FSRS-7 + Compact RWKV-Context Residual (~10 params, <1 KB) ──

export interface HybridContextParams {
  /** Log-odds adjustment on recall from [interference, fatigue, rust, learnerEma, slowLatency, intercept] */
  wLogit: number[];
  /** Stability multiplier adjustments from [slowLatencyOnGood, learnerEma, interferenceAtEncode] */
  wStab: number[];
}

/** Train the compact Hybrid FSRS-7 + Context Residual on the exact same training events */
export function trainHybridContext(
  allLearnerEvents: readonly ReviewEvent[][]
): HybridContextParams {
  const algo = new FSRS7Algorithm(FSRS7_DEFAULT_WEIGHTS, FSRS7_MODEL_BOUNDS);
  // Collect (baseLogit, instFeatures, y) pairs and fit logistic residual via L2-regularized Newton/GD
  const samples: { baseLogit: number; f: number[]; y: number }[] = [];
  for (const events of allLearnerEvents) {
    const states = new Map<number, FSRS7State>();
    const lastDay = new Map<number, number>();
    let ema = 0;
    let lastRespNorm = new Map<number, number>();
    for (const ev of events) {
      const prev = states.get(ev.cardId) ?? null;
      const dt = prev ? Math.max(0, ev.day - (lastDay.get(ev.cardId) ?? ev.day)) : 0;
      if (prev) {
        const baseR = algo.curve(dt, prev).retrievability;
        const ic = extractInstContext(ev, ema);
        const prevLat = lastRespNorm.get(ev.cardId) ?? 0;
        samples.push({
          baseLogit: logit(baseR),
          f: [ic[0]!, ic[1]!, ic[2]!, ic[3]!, prevLat, 1.0],
          y: ev.trueRecalled ? 1 : 0,
        });
      }
      const next = algo.next_state(prev, dt, ev.grade);
      states.set(ev.cardId, next);
      lastDay.set(ev.cardId, ev.day);
      lastRespNorm.set(ev.cardId, Math.log(Math.max(3, ev.responseSec) / 12.0));
      if (ev.repsBefore > 0) {
        const obs = ev.grade === 1 ? 0 : ev.grade === 2 ? 0.65 : 1.0;
        ema = 0.90 * ema + 0.10 * (obs - 0.88);
      }
    }
  }

  const w = [0, 0, 0, 0, 0, 0];
  const lr = 0.18;
  for (let iter = 0; iter < 180; iter++) {
    const g = [0, 0, 0, 0, 0, 0];
    for (const s of samples) {
      let z = s.baseLogit;
      for (let i = 0; i < 6; i++) z += w[i]! * s.f[i]!;
      const err = sigmoid(z) - s.y;
      for (let i = 0; i < 6; i++) g[i] = g[i]! + err * s.f[i]!;
    }
    const inv = 1 / Math.max(1, samples.length);
    for (let i = 0; i < 6; i++) {
      w[i] = w[i]! - lr * (g[i]! * inv + 1e-3 * w[i]!);
    }
  }
  return {
    wLogit: w,
    // Derived stability dampeners: slow response on a "Good" hints at shaky/optimistic pass; positive EMA extends stability
    wStab: [-0.22, 1.35, -0.08],
  };
}

export function makeHybridFsrsRwkvArm(params: HybridContextParams): SchedulerArm {
  const algo = new FSRS7Algorithm(FSRS7_DEFAULT_WEIGHTS, FSRS7_MODEL_BOUNDS);
  return {
    id: 'hybrid_fsrs7_ctx',
    name: 'Hybrid FSRS-7 + RWKV-Context',
    createLearnerState(nCards, _cards, targetRetention): SchedulerLearnerState {
      const states: (FSRS7State | null)[] = new Array(nCards).fill(null);
      const lastDay = new Int32Array(nCards).fill(-1);
      const lastLat = new Float64Array(nCards);
      let ema = 0;

      const effectiveState = (cardId: number): FSRS7State | null => {
        const s = states[cardId]!;
        if (!s) return null;
        // Modulate stability smoothly by learner EMA & last response fluency
        const mult = Math.exp(
          Math.max(-0.55, Math.min(0.55, params.wStab[1]! * ema + params.wStab[0]! * Math.max(0, lastLat[cardId]! - 0.25)))
        );
        return {
          stability: Math.max(0.1, s.stability * mult),
          stabilityFast: Math.max(0.05, s.stabilityFast * mult),
          difficulty: s.difficulty,
        };
      };

      return {
        predictRecall(cardId, day, ctx) {
          const st = effectiveState(cardId);
          if (!st) return 0.85;
          const dt = Math.max(0, day - lastDay[cardId]!);
          const baseR = algo.curve(dt, st).retrievability;
          const ic = extractInstContext(ctx, ema);
          const f = [ic[0]!, ic[1]!, ic[2]!, ic[3]!, lastLat[cardId]!, 1.0];
          let delta = 0;
          for (let i = 0; i < 6; i++) delta += params.wLogit[i]! * f[i]!;
          return sigmoid(logit(baseR) + delta);
        },
        observe(ev) {
          const prev = states[ev.cardId]!;
          const dt = prev ? Math.max(0, ev.day - lastDay[ev.cardId]!) : 0;
          // Latency-aware soft downgrade: if grade===3 ("Good") took >20s, treat as HARD (2) for stability update!
          // This directly counters noisy optimistic self-grades!
          const effectiveGrade: Grade = ev.grade === 3 && ev.responseSec > 20.5 ? 2 : ev.grade;
          const next = algo.next_state(prev, dt, effectiveGrade);
          // Mild interference encoding dampening if reviewed under high sibling interference
          if (ev.clusterInterference > 1.2 && effectiveGrade >= 2) {
            const damp = Math.max(0.78, 1 + params.wStab[2]! * (ev.clusterInterference - 1.0));
            next.stability = Math.max(0.15, next.stability * damp);
          }
          states[ev.cardId] = next;
          lastDay[ev.cardId] = ev.day;
          lastLat[ev.cardId] = Math.log(Math.max(3, ev.responseSec) / 12.0);
          if (ev.repsBefore > 0) {
            const obs = ev.grade === 1 ? 0 : ev.grade === 2 ? 0.65 : 1.0;
            ema = 0.90 * ema + 0.10 * (obs - 0.88);
          }
          if (ev.grade === 1) return 1;
          const eff = effectiveState(ev.cardId)!;
          return Math.max(1, Math.min(365, algo.next_interval(eff, targetRetention)));
        },
        disperseDue: disperseSiblingDue,
      };
    },
  };
}
