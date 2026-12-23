/** Study reads only what could matter today. It must still come to the same plan as somebody who read everything. */
import { expect, test, vi } from 'vitest';
import { plan, type PlanInput } from '../src/server/learn/planner.ts';
import { read } from '../src/server/learn/read.ts';
import { learn, type Held } from '../src/server/learn/schedule.ts';
import { DAY, dayOf, HOUR, recallAt, startOf } from '../src/shared/memory.ts';
import type { Body, TopicKind } from '../src/shared/types.ts';
import { BORN, desk, type Desk } from './learn.db.ts';
import { everything } from './learn.everything.ts';
import { large } from './learn.large.ts';
import { dice } from './learn.life.ts';

vi.mock('../src/server/make/more.ts', () => ({ ensureQuestions: async () => {}, ensureApart: async () => {}, fixQuestion: async () => {} }));
vi.mock('../src/server/lesson/ahead.ts', () => ({ ensureLessons: async () => {}, ensureHelp: async () => {} }));

const tz = 'America/Chicago', now = BORN + 60 * DAY + 14 * HOUR;
/** A library with a bit of everything in it, thrown together at random. */
async function library(seed: number): Promise<Desk> {
  const d = await desk(tz), luck = dice(seed), pick = <T>(list: readonly T[]) => list[Math.floor(luck() * list.length)]!, put = (table: string, row: Record<string, unknown>) => d.db.prepare(`INSERT OR IGNORE INTO ${table}(${Object.keys(row).join(',')}) VALUES(${Object.keys(row).map(() => '?').join(',')})`).bind(...Object.values(row)).run(); let n = 0;
  await put('prefs', { owner: 1, minutes: pick([3, 10, 25]) }); const load = pick([0.1, 0.3, 0.7]), ids: string[] = [], quiet = luck() < 0.5;
  for (let t = 0; t < 2 + Math.floor(luck() * 5); t++) {
    const kind = pick(['subject', 'subject', 'text', 'set'] as TopicKind[]), id = await d.topic('t' + t, { kind, state: pick(['learning', 'learning', 'learning', 'paused', 'queued', 'making']), keep: pick([0.8, 0.9, 0.95]), by: luck() < 0.15 ? now + Math.floor(luck() * 60) * DAY : 0, position: luck() }), size = 3 + Math.floor(luck() * 25), reached = Math.floor(luck() * size * 1.2), own: string[] = [];
    if (luck() < 0.08) await d.db.prepare('UPDATE topic SET archived_at=1 WHERE id=?').bind(id).run();
    for (let k = 0; k < size; k++) {
      const i = `${id}i${k}`, line = kind === 'text'; ids.push(i); own.push(i); const met = k < reached && luck() < 0.95; await d.idea(i, id, { position: k, kind: line ? 'line' : kind === 'set' ? 'symbol' : pick(['concept', 'fact', 'word']), taught: met ? now - 30 * DAY : 0 });
      if (luck() < 0.04) await d.db.prepare('UPDATE idea SET archived_at=1 WHERE id=?').bind(i).run();
      for (const [m, rung] of (line ? [3] : [1, 3, 4]).entries()) if (luck() < 0.93) { const body = (rung === 1 ? { kind: 'choose', options: [{ text: 'a' }, { text: 'b' }], right: 0 } : line ? { kind: 'recite', line: 'x', hide: 'all' } : { kind: 'recall' }) as unknown as Body; await d.question(`${i}q${m}`, i, body, { rung }); await d.db.prepare('UPDATE question SET asked_at=?, state=? WHERE id=?').bind(met && luck() < 0.7 ? now - Math.floor(luck() * 50 * DAY) : 0, luck() < 0.95 ? 'ready' : 'doubted', `${i}q${m}`).run(); }
      if (!met) { if (k < reached) await put('taught', { idea: i, at: now - Math.floor(luck() * 3 * DAY), owner: 1 }), await d.db.prepare('UPDATE idea SET taught_at=? WHERE id=?').bind(now - DAY, i).run(); continue; }
      const at = !quiet && luck() < 0.15 ? now - Math.floor(luck() * 14 * HOUR) : now - Math.floor((quiet ? 6 : 0) * DAY + luck() * 30 * DAY), late = luck() < load, solid = luck() < 0.7, due = startOf(dayOf(now, tz) + (late ? -Math.floor(luck() * 12) : 1 + Math.floor(luck() * 40)), tz), misses = luck() < 0.1 ? 1 + Math.floor(luck() * 2) : 0, a = `a${++n}`, outcome = misses ? 'miss' : 'right';
      await put('memory', { idea: i, owner: 1, s: 1 + luck() * 60, f: 1 + luck() * 5, d: 5, state: solid ? 2 : pick([1, 1, 2]), step: 0, at, due: Math.max(due, startOf(dayOf(at, tz) + 1, tz)), reps: 1 + Math.floor(luck() * 5), misses, solid: solid && !misses ? 1 : 0, rung: 1 + Math.floor(luck() * 5), ours: 1 });
      await put('answer', { id: a, owner: 1, idea: i, question: `${i}q0`, asked: '{}', at, reply: '{}', outcome, judged: '{}' }); await put('evidence', { idea: i, at, answer: a, owner: 1, question: `${i}q0`, tz, outcome, counts: 1 });
      if (luck() < 0.08) await put('lesson', { id: 'l' + n, owner: 1, idea: i, purpose: 'help', kind: 'steps', body: '{}', created_at: at + Math.floor(luck() * 2 * DAY) - DAY / 4 }); if (luck() < 0.03) await put('taught', { idea: i, at: now - Math.floor(luck() * 2 * DAY), owner: 1, lesson: 'l' + n, help: 1, asked: 1 });
    }
    for (let k = 0; k + 2 < own.length; k += 3) { const three = own.slice(k, k + 3); if (kind === 'text' && luck() < 0.6) await d.question(`${three[0]}verse`, three[0]!, { kind: 'recite', line: 'x\ny\nz', before: '', after: '', hide: 'all' }, { parts: three.map((idea) => ({ says: idea, core: true, idea })) }); if (kind === 'set' && luck() < 0.6) await d.question(`${three[0]}spell`, three[0]!, { kind: 'spell', word: 'x', units: three.map((idea) => ({ unit: 'x', says: 'x', idea })) }, { rung: 5 }); if (kind === 'subject' && luck() < 0.4) await put('link', { owner: 1, a: three[2], b: three[0], how: 'needs', created_at: 0 }); }
  }
  for (let k = 0; k < 6; k++) { const a = pick(ids), b = pick(ids); if (a !== b) { await put('link', { owner: 1, a, b, how: 'like', created_at: 0 }); await d.question(`apart${k}`, a, { kind: 'recall', accept: [], long: false }, { origin: `apart:${a}:${b}` }); await d.db.prepare('UPDATE question SET asked_at=? WHERE id=?').bind(luck() < 0.5 ? 0 : now - Math.floor(luck() * 12 * DAY), `apart${k}`).run(); } }
  return d;
}

test('a plan from what could matter is the plan from everything', { timeout: 60_000 }, async () => {
  let steps = 0, kinds = new Set<string>(), full = 0;
  for (let seed = 1; seed <= Number(process.env.SCRY_LIVES ?? 200) / 4; seed++) {
    const d = await library(seed), ctx = d.ctx(now), some = (await d.db.prepare(`SELECT id FROM question WHERE state='ready' ORDER BY id`).all<{ id: string }>()).results, first = some[seed % some.length]?.id;
    for (const o of [{}, { first }, { more: true }, { topic: 't0' }, { topic: 't1', more: true }]) {
      const r = await read(ctx, o), mine = plan(r.input), theirs = plan(await everything(ctx, o, r.input)); steps += mine.length; for (const p of mine) kinds.add(`${p.do} ${p.because}`); if (mine.length > 30) full++;
      expect(mine.slice(0, 40), `seed ${seed} ${JSON.stringify(o)}`).toEqual(theirs.slice(0, 40)); if (!o.more) expect(mine.length).toBe(theirs.length);
    }
  }
  expect([...kinds].sort()).toEqual(['ask again', 'ask apart', 'ask due', 'ask early', 'ask easier', 'ask new', 'learn easier', 'learn new']); expect(steps).toBeGreaterThan(1500); expect(full).toBeGreaterThan(0);
});

test('after months away, the few that fit are as well remembered as the best of all that wait', async () => {
  const d = await desk(tz), at = Date.UTC(2026, 5, 3, 1), today = startOf(dayOf(at, tz), tz), luck = dice(1); await large(d.db, 1, at, tz, { ideas: 2500, topics: 10 });
  // Every idea went through its own checks on time, until they stopped somewhere in the last five months.
  await d.db.batch((await d.db.prepare('SELECT idea FROM memory').all<{ idea: string }>()).results.map(({ idea }) => {
    let m: Held | null = null; for (let when = today - (150 + luck() * 500) * DAY, stop = today - luck() * 150 * DAY; when < stop; when = m!.due + 14 * HOUR) m = learn(idea, m, { at: when, tz, outcome: !m || luck() < 0.9 ? 'right' : 'miss' }, 0.9);
    return d.db.prepare('UPDATE memory SET s=?, f=?, d=?, at=?, due=?, reps=?, misses=?, solid=?, state=?, step=? WHERE idea=?').bind(m!.s, m!.f, m!.d, m!.at, m!.due, m!.reps, m!.misses, m!.solid ? 1 : 0, m!.state, m!.step, idea);
  }));
  const r = await read(d.ctx(at)), all = await everything(d.ctx(at), {}, r.input), due = all.ideas.filter((i) => i.memory && i.memory.due <= at), memory = new Map(all.ideas.map((i) => [i.id, i.memory])), asked = (of: PlanInput) => plan(of).filter((p) => p.do === 'ask').map((p) => p.idea), mean = (ids: string[]) => ids.reduce((n, id) => n + recallAt(memory.get(id)!, at), 0) / ids.length;
  const mine = mean(asked(r.input)), best = mean(asked(all)), any = mean(due.map((i) => i.id)); expect(due.length).toBeGreaterThan(400); expect(r.input.ideas.length).toBeLessThan(300); expect(asked(r.input).length).toBeGreaterThan(20);
  expect(mine, `chosen ${mine.toFixed(3)}, best ${best.toFixed(3)}, all ${any.toFixed(3)}`).toBeGreaterThan(best - 0.005); expect(mine).toBeGreaterThan(any + 0.03);
});
