import type { Body } from '../../../shared/types';

type Scale = Pick<Extract<Body, { kind: 'estimate' }>, 'low' | 'high' | 'scale' | 'within' | 'value'>;
const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n));
/** 1, 2 or 5 times a power of ten: the largest that is no more than `n`. */
const nice = (n: number) => { const p = 10 ** Math.floor(Math.log10(n)), m = n / p; return (m >= 5 ? 5 : m >= 2 ? 2 : 1) * p; };
const tidy = (n: number) => Number(n.toPrecision(12));
const isLog = (b: Scale) => b.scale === 'log' && b.low > 0;

/** Where a number sits on the scale, 0..1, and back. */
export const placeOf = (b: Scale, n: number) => clamp(isLog(b) ? Math.log(n / b.low) / Math.log(b.high / b.low) : (n - b.low) / (b.high - b.low), 0, 1);
export const numberAt = (b: Scale, x: number) => round(b, isLog(b) ? b.low * (b.high / b.low) ** clamp(x, 0, 1) : b.low + clamp(x, 0, 1) * (b.high - b.low));

/** How finely the scale can be set: a finger's width across the screen, and never coarser than the answer needs. */
function step(b: Scale, n: number): number {
  if (b.scale === 'year') return Math.max(1, nice(Math.max(1, Math.min((b.high - b.low) / 160, b.within / 2))));
  if (isLog(b)) return nice(Math.max(Math.abs(n), b.low) * Math.min(0.05, (b.high / b.low) ** (1 / 160) - 1));
  return nice(Math.max(Math.min((b.high - b.low) / 160, (b.within || Infinity) / 2), (b.high - b.low) / 2000));
}
const round = (b: Scale, n: number) => { const s = step(b, n); return tidy(Math.round(n / s) * s); };
export const move = (b: Scale, n: number, by: number) => clamp(round(b, n + by * step(b, n)), b.low, b.high);

/** A few numbers worth writing under the scale. */
export function marks(b: Scale, room = 4): number[] {
  if (isLog(b)) { const from = Math.ceil(Math.log10(b.low) - 1e-9), to = Math.floor(Math.log10(b.high) + 1e-9), every = Math.max(1, Math.ceil((to - from) / room)); const tens = Array.from({ length: Math.max(0, Math.floor((to - from) / every) + 1) }, (_, i) => tidy(10 ** (from + i * every))); return tens.length > 1 ? tens : [b.low, b.high]; }
  const s = nice(((b.high - b.low) / room) * 1.999), out: number[] = []; for (let n = Math.ceil(b.low / s - 1e-9) * s; n <= b.high + s * 1e-6; n += s) out.push(tidy(n)); return out;
}
const UP = '⁰¹²³⁴⁵⁶⁷⁸⁹', power = (e: number) => `10${e < 0 ? '⁻' : ''}${[...String(Math.abs(e))].map((d) => UP[Number(d)]).join('')}`;
/** Under a narrow scale: 10K, 1M, and powers of ten where names run out. */
export const brief = (b: Scale, n: number) => (b.scale === 'year' ? (n < 0 ? `${-n} BC` : String(n)) : isLog(b) && (b.high >= 1e13 || b.low < 1e-3) ? power(Math.round(Math.log10(n))) : Math.abs(n) >= 10_000 ? new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n) : n.toLocaleString('en-US', { maximumSignificantDigits: 4 }));
/** The number itself, large: 343, 30,000, 1.6 trillion. */
export const large = (b: Scale, n: number) => (b.scale === 'year' ? brief(b, n) : Math.abs(n) >= 1e6 ? new Intl.NumberFormat('en-US', { notation: 'compact', compactDisplay: 'long', maximumSignificantDigits: 3 }).format(n) : n.toLocaleString('en-US', { maximumSignificantDigits: 6 }));
