/** Told once what they asked for is ready: only if they left before it was, once for all of it, and never about anything else. */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { ready, say, type Made } from '../src/server/account/ready.ts';
import type { Env } from '../src/server/env.ts';
import { MINUTE } from '../src/shared/memory.ts';
import { phones, type Phone } from './phone.ts';
import { world, type Person, type World } from './world.ts';

let w: World, env: Env, service: Awaited<ReturnType<typeof phones>>;
beforeAll(async () => { service = await phones(); w = await world(service.keys); env = { DB: w.db, FILES: w.files, LOCAL: '1', MOUNTS: w.url, ...service.keys } as unknown as Env; }, 60_000);
afterAll(async () => { await w.stop(); service.stop(); });
const reached = async () => { const p = await w.person(), d = service.phone(); await p.call('push_subscribe', { endpoint: d.endpoint, keys: d.keys }); return [p, d] as [Person, Phone]; };
const later = (minutes = 1) => ready(env, Date.now() + minutes * MINUTE), words = (d: Phone) => d.got.map((g) => `${g.message.notification.title}: ${g.message.notification.body}`);

describe('leaving while something is being made', () => {
  test('is followed by one notification that opens it', async () => {
    const [p, d] = await reached(), { topic } = await p.call('add', { wish: 'how tides work' }); await p.call('away', {}); await later(0);
    await w.settled(); await later(); await later(2);
    const made = await p.call('topic', { id: topic }); expect(words(d)).toEqual([`${made.title}: ${made.ideas.length} ideas, ready to learn.`]);
    expect(d.got[0]).toMatchObject({ headers: { topic: 'ready' }, message: { web_push: 8030, notification: { navigate: `${w.url}topic/${topic}` }, scry: { tag: 'ready' } } });
  });

  test('says nothing before all of it is ready, then names all of it', async () => {
    const [p, d] = await reached(), first = await p.call('add', { wish: 'why the sky is blue' }); await w.settled();
    await p.call('away', {}); const second = await p.call('add', { wish: 'how bread rises' });               // sent as they put the phone away
    await w.db.prepare(`UPDATE job SET ended_at=? WHERE topic=?`).bind(Date.now() + 1, first.topic).run();
    await w.db.prepare(`INSERT INTO job(id,owner,topic,kind,state,created_at,started_at,beat) VALUES('j_slow',?,?,'write','running',?1,?1,?1)`.replace(/\?1/g, String(Date.now()))).bind(p.id, second.topic).run();
    await later(); expect(d.got).toEqual([]);
    await w.db.prepare(`UPDATE job SET state='done', ended_at=? WHERE id='j_slow'`).bind(Date.now()).run(); await w.settled(); await later();
    const names = await Promise.all([first, second].map(async (t) => (await p.call('topic', { id: t.topic })).title));
    expect(words(d)).toEqual([`2 topics are ready: ${names.join(' and ')}.`]); expect(d.got[0]!.message.notification.navigate).toBe(`${w.url}library`);
  });

  test('is called off by coming back', async () => { const [p, d] = await reached(); await p.call('add', { wish: 'what makes glass clear' }); await p.call('away', {}); await p.call('away', { back: true }); await w.settled(); await later(); expect(d.got).toEqual([]); });

  test('is about what they asked for, not what came later or was there before', async () => {
    const [p, d] = await reached(); await p.call('add', { wish: 'knots worth tying' }); await w.settled(); await p.call('away', {}); await later(1); await later(3);
    const agent = await p.agent(); await agent.call('add', { wish: 'how locks work' }); await w.settled(); await later(4); expect(d.got).toEqual([]);
  });

  test('stays quiet for someone who has turned notifications off', async () => { const [p, d] = await reached(); await p.call('remind', { on: false }); await p.call('add', { wish: 'how magnets work' }); await p.call('away', {}); await w.settled(); await later(); expect(d.got).toEqual([]); });
});

test('the words', () => {
  const made = (title: string, more: Partial<Made> = {}): Made => ({ id: 't', title, kind: 'subject', ideas: 6, wrong: '', ...more }), line = (...m: Made[]) => { const s = say(m); return `${s.title} | ${s.body} | ${s.to}`; };
  expect(line(made('Tides'))).toBe('Tides | 6 ideas, ready to learn. | topic/t');
  expect(line(made('Petrichor', { ideas: 1 }))).toBe('Petrichor | Ready to learn. | topic/t');
  expect(line(made('Ozymandias', { kind: 'text', ideas: 14 }))).toBe('Ozymandias | 14 lines, ready to learn. | topic/t');
  expect(line(made('Spanish.apkg', { file: true, ideas: 1204 }))).toBe('Spanish.apkg | 1,204 ideas brought in. | bring');
  expect(line(made('A Page', { wrong: 'That page could not be opened. Paste its text instead.' }))).toBe('A Page | That page could not be opened. Paste its text instead. | topic/t');
  expect(line(made('Tides'), made('Glass'), made('Knots'))).toBe('3 topics are ready | Tides, Glass, and Knots. | library');
  expect(line(made('Tides'), made('A Page', { wrong: 'x' }))).toBe('1 topic is ready | Tides. A Page needs another try. | library');
  expect(line(made('A Page', { wrong: 'x' }), made('Glass', { wrong: 'x' }))).toBe('2 topics are not finished | A Page and Glass. | library');
});
