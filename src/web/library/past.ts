/** One idea's memory from the first answer to now, and on as it would fade. All of it is Scry's estimate; only the answers are facts. */
import { DAY, standing } from '../../shared/memory';
import type { AnswerRow, Memory } from '../../shared/types';

/** Places are 0 to 1, from the first answer to a year from now. */
export interface Past { /** Where now is. */ today: number; answers: { row: AnswerRow; x: number }[]; /** The chance of recalling it there. */ recall(x: number): number; when(x: number): number; /** Where a moment still to come is. */ xOf(when: number): number }

/** A miss stays visible in the picture until the idea is recalled again, so it does here. */
const AFTER_MISS = 0.4, YEAR = Math.log1p(365), LEFT = 0.68, FORTNIGHT = Math.log1p(14);
/** Forgetting is quick at first and then slow. Between two known points it goes that way. */
const POWER = 0.3;

/** `apart`: the least room between two answers, when there is that much. */
export function pastOf(rows: AnswerRow[], memory: Memory | null, now: number, apart = 0): Past | null {
  const list = [...rows].sort((a, b) => a.at - b.at), first = Math.min(list[0]?.at ?? Infinity, memory?.at ?? Infinity); if (!Number.isFinite(first)) return null;
  // Ideas come back after ever longer rests. Time drawn the same way gives every answer its room, and a young idea a short past.
  const days = (t: number) => Math.max(0, t - first) / DAY, span = Math.log1p(days(now)), n = list.length, today = Math.max(LEFT * Math.min(1, span / FORTNIGHT), Math.min(LEFT, apart * n)), gap = n ? Math.min(apart, today / n) : 0;
  const at = list.map((r) => (span ? (today * Math.log1p(days(r.at))) / span : 0));
  for (let k = 1; k < n; k++) at[k] = Math.max(at[k]!, at[k - 1]! + gap); for (let k = n - 1, most = today - gap / 2; k >= 0; k--, most = at[k + 1]! - gap) at[k] = Math.max(0, Math.min(at[k]!, most));
  // Answers and now are fixed points; time runs evenly between them.
  const fixed = [...(n ? list.map((r, k) => ({ t: r.at, x: at[k]! })) : [{ t: first, x: 0 }]), { t: now, x: today }];
  const xOf = (t: number) => today + (1 - today) * Math.min(1, Math.log1p(Math.max(0, t - now) / DAY) / YEAR);
  const when = (x: number) => {
    if (x >= today) return now + Math.expm1(((x - today) / (1 - today)) * YEAR) * DAY;
    const k = Math.max(0, fixed.findLastIndex((f) => f.x <= x)), a = fixed[k]!, b = fixed[k + 1] ?? a; return b.x > a.x ? a.t + ((b.t - a.t) * Math.max(0, x - a.x)) / (b.x - a.x) : a.t;
  };
  let missed = false; const after = list.map((row) => { missed = row.outcome === 'miss' || (missed && row.outcome !== 'right' && row.outcome !== 'close'); return missed ? AFTER_MISS : 1; });
  function recall(x: number): number {
    const t = when(x), k = x >= today ? n - 1 : at.findLastIndex((p) => p <= x), last = list[k], next = list[k + 1]; if (!last || !next) return standing(memory, Math.max(t, memory?.at ?? t));
    const from = after[k]!, to = Math.min(from, next.expected ?? from), all = next.at - last.at; if (to >= from || !all) return from;
    return from * Math.pow(1 + (Math.pow(from / Math.max(to, 0.02), 1 / POWER) - 1) * ((t - last.at) / all), -POWER);
  }
  return { today, answers: list.map((row, k) => ({ row, x: at[k]! })), recall, when, xOf };
}
