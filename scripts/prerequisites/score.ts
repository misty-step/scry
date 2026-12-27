import { dayOf } from '../../src/shared/memory.ts';
import type { Pair, Trial } from './pilot.ts';

function median(values: number[]) {
  const sorted = values.toSorted((a, b) => a - b);
  return (sorted[Math.floor((values.length - 1) / 2)]! + sorted[Math.floor(values.length / 2)]!) / 2;
}

export function score(pairs: Pair[], source: 'simulation' | 'pilot') {
  const targets = new Set<string>();
  const complete = pairs.filter(({ day, tz, standard, prerequisite }) => {
    if (standard.extra || !prerequisite.extra || dayOf(prerequisite.extra.at, tz) !== day || prerequisite.extra.at >= (prerequisite.retry?.at ?? 0)) return false;
    const arms = [standard, prerequisite];
    if (new Set(arms.flatMap((t) => [t.target, t.needs])).size !== 4 || arms.some((t) => targets.has(t.target))) return false;
    if (!arms.every((t) => t.retry && t.tomorrow && t.tomorrow.question === t.probe &&
      t.misses.every((at) => dayOf(at, tz) === day) && t.misses[0] < t.misses[1] && t.misses[1] < (t.extra ?? t.retry).at &&
      dayOf(t.retry.at, tz) === day && dayOf(t.tomorrow.at, tz) === day + 1 &&
      [t.retry.ms, t.tomorrow.ms, t.extra?.ms ?? 1, t.lessonMs ?? 1].every((ms) => Number.isFinite(ms) && ms > 0))) return false;
    for (const t of arms) targets.add(t.target);
    return true;
  });
  const n = complete.length;
  if (!n) return { n, keep: false, metrics: null };
  function arm(trials: Trial[]) {
    const right = trials.filter((t) => t.tomorrow!.outcome === 'right').length;
    const thirdMiss = trials.filter((t) => t.retry!.outcome === 'miss').length;
    const medianMs = median(trials.map((t) => (t.lessonMs ?? 0) + (t.extra?.ms ?? 0) + t.retry!.ms));
    return { right, thirdMiss, medianMs };
  }
  const standard = arm(complete.map((p) => p.standard)), prerequisite = arm(complete.map((p) => p.prerequisite));
  const recallPP = 100 * (prerequisite.right - standard.right) / n, addedMs = prerequisite.medianMs - standard.medianMs;
  const keep = source === 'pilot' && n === 30 && pairs.length === n && recallPP >= 10 && addedMs < 30_000;
  return { n, keep, metrics: { standard, prerequisite, recallPP, addedMs } };
}

/** Only write the human run after all return visits. Leave the simulation ledger untouched. */
export function pilotLedger(pairs: Pair[]) {
  const result = score(pairs, 'pilot');
  if (result.n !== 30 || pairs.length !== 30 || !result.metrics) return null;
  const { standard, prerequisite, recallPP, addedMs } = result.metrics;
  const end = Math.max(...pairs.flatMap((p) => [p.standard.tomorrow!.at, p.prerequisite.tomorrow!.at]));
  return { schema: 'studio-evals/v1', runs: [{
    id: 'scry-prerequisites', name: 'One prerequisite before retry', scope: 'Scry', group: 'Project',
    date: new Date(end).toISOString().slice(0, 10), config: 'Opt-in terminal pilot · 30 matched pairs',
    metric: 'Next-day unaided recall change', score: recallPP, unit: ' pp', ci: null, usd: null, tokens: null,
    verdict: result.keep ? 'Keep' : 'Cut', source: 'scripts/prerequisites/README.md',
    takeaway: `Unaided recall went from ${standard.right}/30 to ${prerequisite.right}/30. Median study time changed by ${addedMs / 1000}s.`,
    note: 'One learner. Random assignment within matched pairs. Keep at +10 percentage points or more with less than 30 seconds added.',
    evidence: { source: 'pilot', result, trials: pairs },
  }] };
}
