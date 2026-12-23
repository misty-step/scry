/** The same question in other words: under another idea of the topic, or asked about this one on an earlier visit. */
import type { Ctx } from '../env.ts';
import { alike } from '../models/openrouter.ts';
import { nearest, same, type Asks } from './check.ts';

/** From here up, two questions are one. Of 4,593 pairs from eight real topics, the five above it were all repeats, at 0.92 and more; the next stood at 0.90. */
const ONE = 0.91;
const nearness = (a: Float32Array, b: Float32Array) => { let d = 0, x = 0, y = 0; for (let i = 0; i < a.length; i++) { d += a[i]! * b[i]!; x += a[i]! ** 2; y += b[i]! ** 2; } return d / (Math.sqrt(x * y) || 1); };

/** For each of these, the one among the others that it repeats. Its words give most repeats away; the nearest few are then compared by meaning, for a small part of a cent. */
export async function twins<T extends Asks>(ctx: Ctx, drafts: Asks[], others: T[]): Promise<(T | undefined)[]> {
  const found = drafts.map((d) => others.find((o) => same(o, d))), open = drafts.flatMap((_, n) => (found[n] ? [] : [n])), few = [...new Set(open.flatMap((n) => nearest(drafts[n]!, others, 5)))]; if (!few.length) return found;
  const say = (q: Asks) => `${q.prompt} ${q.answer}`, v = await alike(ctx, [...open.map((n) => say(drafts[n]!)), ...few.map(say)]).catch(() => null); if (!v) return found;
  for (const [i, n] of open.entries()) found[n] = few.map((o, k) => ({ o, s: nearness(v[i]!, v[open.length + k]!) })).filter((x) => x.s >= ONE).sort((a, b) => b.s - a.s)[0]?.o;
  return found;
}
