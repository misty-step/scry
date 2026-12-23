/** Learning how someone remembers from what they have answered, and making their memories again when that says something new. */
import { DAY, EVERYONE, type Mind } from '../../shared/memory.ts';
import type { Outcome } from '../../shared/types.ts';
import type { Ctx } from '../env.ts';
import type { Kind } from '../make/jobs.ts';
import { far, fit, MOST, type Counted } from './fit.ts';
import { remake } from './log.ts';
import { mindOf } from './mind.ts';
import { gradeOf, modelOf } from './schedule.ts';

interface Told { idea: string; at: number; outcome: Outcome; help: number; already: number; /** How strong the memory is, where these answers have to explain it */ s: number | null }
/** What someone answered, idea by idea, for the ideas they answered last. Without those that came from elsewhere with only part of their history. */
async function lives(ctx: Ctx, mind: Mind): Promise<Counted[][]> {
  const { results } = await ctx.db.prepare(`WITH told AS (
      SELECT e.idea, e.at, e.outcome, e.help, e.already, NULL s FROM evidence e WHERE e.owner=?1 AND e.counts=1 AND NOT EXISTS (SELECT 1 FROM base b WHERE b.idea=e.idea)
      UNION ALL SELECT a.idea, a.at, a.outcome, a.help, a.already, m.s FROM memory m CROSS JOIN answer a ON a.idea=m.idea WHERE m.owner=?1 AND m.ours=0 AND a.counts=1 AND a.void=0 AND NOT EXISTS (SELECT 1 FROM evidence e WHERE e.answer=a.id AND e.idea=a.idea)),
    room AS (SELECT idea, SUM(n) OVER (ORDER BY last DESC, idea) total FROM (SELECT idea, COUNT(*) n, MAX(at) last FROM told GROUP BY idea))
    SELECT told.* FROM room JOIN told ON told.idea=room.idea WHERE room.total<=?2 ORDER BY told.idea, told.at`).bind(ctx.owner, MOST).all<Told>();
  const model = modelOf(mind);
  return [...Map.groupBy(results, (t) => t.idea).values()].flatMap((of) => {
    const life = of.map((t, k): Counted => ({ at: t.at, grade: gradeOf({ outcome: t.outcome, help: t.help > 0, already: t.already > 0 }, !k) as Counted['grade'] })), s = of[0]!.s; if (s === null) return [life];
    const now = life.reduce<ReturnType<typeof model.next_state> | null>((m, e, k) => model.next_state(m, m ? (e.at - life[k - 1]!.at) / DAY : 0, e.grade), null)!; return Math.abs(now.stability / s - 1) < 0.01 ? [life] : [];
  });
}

export const kinds = {
  mind: {
    async run(ctx, { kept, keep }) {
      const { db, owner } = ctx;
      if (!kept.was) {
        const was = await mindOf(ctx), all = await lives(ctx, was), found = await fit(all, was.weights), reach = far(all), tried = (await db.prepare('SELECT COUNT(*) n FROM answer WHERE owner=? AND counts=1 AND void=0').bind(owner).first<number>('n')) ?? 0;
        await db.prepare('INSERT INTO mind(owner,tried) VALUES(?1,?2) ON CONFLICT(owner) DO UPDATE SET tried=?2').bind(owner, tried).run();
        // Nothing better, and no longer gaps that would let what is known already reach further.
        if (!found && (was === EVERYONE || reach < was.far * 1.1)) return;
        // How the memories were made until now comes first: without it, work that was cut short could not be taken up again.
        await keep({ was });
        await (found ? db.prepare('UPDATE mind SET far=?2, weights=?3, answers=?4, was=?5, now=?6, at=?7 WHERE owner=?1').bind(owner, reach, JSON.stringify(found.weights), found.answers, found.was, found.now, Date.now()) : db.prepare('UPDATE mind SET far=?2 WHERE owner=?1').bind(owner, reach)).run();
      }
      const now = await mindOf(ctx); for (let after = String(kept.after ?? ''); (after = await remake(ctx, kept.was as Mind, now, after)); ) await keep({ after });
    },
  },
} satisfies Record<string, Kind>;
