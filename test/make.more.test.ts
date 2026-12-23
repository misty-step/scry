/** Keeping what was made worth asking about: new questions before the old run out, two ideas told apart, doubted questions put right, another picture. */
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import type { Ctx, Env } from '../src/server/env.ts';
import { backstage, runJob } from '../src/server/make/jobs.ts';
import { ensureApart, ensureQuestions, fixQuestion } from '../src/server/make/more.ts';
import { members } from './make/stand-in.ts';
import { world, type Person, type World } from './world.ts';

let w: World, you: Person;
/** Whole topics are made here, by several jobs at once: quick on a quiet machine, slow on a busy one. */
const LONG = 60_000; vi.setConfig({ testTimeout: LONG });
beforeAll(async () => { w = await world(); you = await w.person(); }, 60_000);
afterAll(() => w.stop());

const env = (): Env => ({ DB: w.db, FILES: w.files, LOCAL: '1', MOUNTS: w.url, MODEL_API: w.models.url, OPENROUTER_API_KEY: 'test', JOBS: { send: async ({ job }: { job: string }) => { await runJob(env(), job); } } }) as unknown as Env;
/** As another part of the server would call these, for one person. */
const as = async (use: (ctx: Ctx) => Promise<unknown>, who = you) => { const later: Promise<unknown>[] = [], ctx = (await backstage(env(), who.id, later))!; await use(ctx); while (later.length) await later.pop(); await w.settled(LONG); };
const make = async (wish: string) => { const { topic } = await you.call('add', { wish, start: true }); await w.settled(LONG); return you.call('topic', { id: topic }); };
interface Row { id: string; rung: number; kind: string; prompt: string; body: string; answer: string; origin: string; state: string; asked: number }
const questions = (idea: string) => w.db.prepare(`SELECT id, rung, kind, prompt, body, answer, origin, state, asked FROM question WHERE idea=? AND deleted_at=0 ORDER BY rung, created_at`).bind(idea).all<Row>().then((r) => r.results);
/** They have learned this and stand on some rung, having seen every question it has. */
const learned = async (idea: string, rung: number) => { const now = Date.now(); await w.db.batch([w.db.prepare('UPDATE idea SET taught_at=? WHERE id=?').bind(now, idea), w.db.prepare('UPDATE question SET asked=1, asked_at=? WHERE idea=?').bind(now, idea), w.db.prepare(`INSERT OR REPLACE INTO memory(idea,owner,s,f,d,at,due,reps,rung) VALUES(?,?,3,3,5,?,?,3,?)`).bind(idea, you.id, now, now, rung)]); };
const jobs = (kind: string) => w.db.prepare('SELECT COUNT(*) n FROM job WHERE owner=? AND kind=?').bind(you.id, kind).first<number>('n');

describe('new questions', () => {
  test('are ready before an idea runs out at its rung, are unlike the old, and are made once', async () => {
    const t = await make('why is the sky blue'), idea = t.ideas[1]!.id; await learned(idea, 4); const before = await questions(idea);
    await as((ctx) => ensureQuestions(ctx, [idea])); const now = await questions(idea), fresh = now.filter((q) => q.origin === 'fresh'); expect(fresh.length).toBeGreaterThanOrEqual(2); expect(fresh.every((q) => q.rung >= 4 && q.asked === 0 && q.state === 'ready')).toBe(true);
    const old = new Set(before.map((q) => q.prompt)); expect(fresh.some((q) => old.has(q.prompt))).toBe(false); expect(new Set(fresh.map((q) => q.prompt)).size).toBe(fresh.length);
    const sent = JSON.stringify(w.models.calls.filter((c) => JSON.stringify(c.body).includes('asked_before')).at(-1)!.body); for (const q of before) expect(sent).toContain(q.prompt.slice(0, 30));
    const n = await jobs('fresh'); await as((ctx) => ensureQuestions(ctx, [idea])); expect(await jobs('fresh')).toBe(n);
  });
  test('are not made for something never recalled, or for words known by heart', async () => {
    const t = await make('why is the sky blue'), n = await jobs('fresh'); await as((ctx) => ensureQuestions(ctx, t.ideas.map((i) => i.id))); expect(await jobs('fresh')).toBe(n);
    const poem = await make('Ozymandias'); await learned(poem.ideas[2]!.id, 3); await as((ctx) => ensureQuestions(ctx, [poem.ideas[2]!.id])); expect(await jobs('fresh')).toBe(n);
  });
  test('for a code are spelled with only the letters already learned, never the same word twice, and cost nothing', async () => {
    const t = await make('NATO phonetic alphabet'), names = new Map((members('nato').members as { a: string; b: string }[]).map((m) => [m.a, m.b])), at = (l: string) => t.ideas.find((i) => i.title === l)!.id, known = ['A', 'C', 'E', 'S', 'T'];
    for (const l of known) await learned(at(l), 4); const calls = w.models.calls.length, seen = new Set<string>();
    for (let round = 0; round < 8; round++) {
      await as((ctx) => ensureQuestions(ctx, [at('A')])); const next = (await questions(at('A'))).filter((q) => !q.asked && q.kind === 'spell'); expect(next.length).toBe(3);
      for (const q of next) {
        const { word, units } = JSON.parse(q.body) as { word: string; units: { unit: string; says: string; idea: string }[] }; expect(seen.has(word)).toBe(false); seen.add(word); expect(q.prompt).toContain(word); expect(units.map((u) => u.unit).join('')).toBe(word); expect(word).toMatch(/^[ACEST]*A[ACEST]*$/);
        for (const u of units) { expect(u.says).toBe(names.get(u.unit)); expect(u.idea).toBe(at(u.unit)); } expect(q.answer).toBe(units.map((u) => u.says).join(' '));
      }
      await w.db.prepare('UPDATE question SET asked=1 WHERE idea=?').bind(at('A')).run();
    }
    expect(w.models.calls.length).toBe(calls);
  });
  test('for what was added to a set later, or put right by hand, come from its own lesson and no longer from the list', async () => {
    const t = await make('NATO phonetic alphabet'), mine = t.ideas[0]!; await you.call('add', { topic: t.id }); await w.settled(LONG); await you.call('edit', { id: mine.id, claim: 'A is Alpha.' });
    const later = (await you.call('topic', { id: t.id })).ideas.find((i) => !t.ideas.some((o) => o.id === i.id))!;
    for (const i of [later, mine]) { await learned(i.id, 4); await as((ctx) => ensureQuestions(ctx, [i.id])); const next = (await questions(i.id)).filter((q) => !q.asked); expect(next.map((q) => q.origin)).toContain('fresh'); expect(next.filter((q) => q.kind === 'spell')).toEqual([]); }
    // Nor is it used any longer to spell with, or to tell its neighbours apart.
    const other = t.ideas[4]!; for (const i of t.ideas.slice(1, 5)) await learned(i.id, 4); await as((ctx) => ensureQuestions(ctx, [other.id])); const words = (await questions(other.id)).filter((q) => !q.asked).map((q) => (JSON.parse(q.body) as { word: string }).word); expect(words).toHaveLength(3); expect(words.join('')).not.toContain('A');
  });
  test('stop for the day once enough have been made', async () => {
    const t = await make('gliders'); await w.db.batch(Array.from({ length: 40 }, (_, n) => w.db.prepare(`INSERT INTO job(id,owner,topic,kind,input,state,created_at) VALUES(?,?,NULL,'fresh','{}','done',?)`).bind(`j_full${n}`, you.id, Date.now())));
    await learned(t.ideas[0]!.id, 3); const n = await jobs('fresh'); await as((ctx) => ensureQuestions(ctx, [t.ideas[0]!.id])); expect(await jobs('fresh')).toBe(n); await w.db.prepare(`DELETE FROM job WHERE id LIKE 'j_full%'`).run();
  });
});

describe('two ideas that get mixed up', () => {
  test('each gain questions only the difference can answer', async () => {
    const t = await make('kites'), [a, b] = t.ideas.map((i) => i.id) as [string, string]; await as((ctx) => ensureApart(ctx, a, b));
    for (const [mine, other] of [[a, b], [b, a]] as const) { const made = (await questions(mine)).filter((q) => q.origin === `apart:${mine}:${other}`); expect(made.length).toBeGreaterThan(0); expect(made.every((q) => q.state === 'ready')).toBe(true); }
    const n = await jobs('apart'); await as((ctx) => ensureApart(ctx, b, a)); expect(await jobs('apart')).toBe(n);
  });
  test('in a set, straight from its members', async () => {
    const t = await make('capitals of South America'), calls = w.models.calls.length, [m, n] = ['Lima', 'Quito'].map((l) => t.ideas.find((i) => i.title === l)!.id) as [string, string]; await as((ctx) => ensureApart(ctx, m, n));
    const made = (await questions(m)).filter((q) => q.origin === `apart:${m}:${n}`); expect(made.length).toBeGreaterThan(0); expect(JSON.stringify(made)).toMatch(/Lima/); expect(JSON.stringify(made)).toMatch(/Quito/); expect(w.models.calls.length).toBe(calls);
  });
});

describe('a doubted question', () => {
  test('is written again in its place, and Undo brings the old one back', async () => {
    const t = await make('lanterns'), idea = t.ideas[0]!.id, q = (await questions(idea)).find((x) => x.rung === 3)!; await w.db.prepare(`UPDATE question SET state='doubted' WHERE id=?`).bind(q.id).run();
    await as((ctx) => fixQuestion(ctx, q.id, 'It could mean two things.')); const now = (await questions(idea)).find((x) => x.id === q.id)!; expect(now).toMatchObject({ state: 'ready', rung: 3, asked: 0 }); expect(now.prompt).not.toBe(q.prompt);
    expect(JSON.stringify(w.models.calls.filter((c) => JSON.stringify(c.body).includes('complaint')).at(-1)!.body)).toContain('It could mean two things.');
    const event = (await w.db.prepare(`SELECT seq, say FROM event WHERE owner=? ORDER BY seq DESC LIMIT 1`).bind(you.id).first<{ seq: number; say: string }>())!; expect(event.say).toContain('Rewrote a question about'); await you.call('undo', { event: event.seq }); expect((await questions(idea)).find((x) => x.id === q.id)!.prompt).toBe(q.prompt);
  });
  test('about words known by heart is let go: they are never reworded', async () => {
    const t = await make('Ozymandias'), q = (await questions(t.ideas[1]!.id))[0]!; await w.db.prepare(`UPDATE question SET state='doubted' WHERE id=?`).bind(q.id).run(); await as((ctx) => fixQuestion(ctx, q.id, 'wrong word')); expect((await w.db.prepare('SELECT state FROM question WHERE id=?').bind(q.id).first<string>('state'))).toBe('retired'); expect((await you.call('topic', { id: t.id })).ideas[1]!.claim).toBe(t.ideas[1]!.claim);
  });
});

describe('another picture', () => {
  const picture = (id: string) => w.db.prepare('SELECT picture, scene FROM idea WHERE id=?').bind(id).first<{ picture: string | null; scene: string }>();
  test('replaces the one they did not care for, and Undo puts it back', async () => {
    const t = await make('harbours'), idea = t.ideas[0]!.id, old = (await picture(idea))!; expect(old.picture).toBeTruthy();
    const { did } = await you.call('redraw', { idea }); await w.settled(LONG); const now = (await picture(idea))!; expect(now.picture).toBeTruthy(); expect(now.picture).not.toBe(old.picture); expect(now.scene).not.toBe(old.scene);
    await you.call('undo', { event: did.event }); expect(await picture(idea)).toEqual(old);
  });
  test('shows what they asked for, and the old one stays if none can be drawn', async () => {
    const t = await make('bridges'), idea = t.ideas[1]!.id, old = (await picture(idea))!; await you.call('redraw', { idea, scene: 'A red rope bridge' }); await w.settled(LONG); expect((await picture(idea))!.scene).toBe('A red rope bridge'); expect(w.models.calls.filter((c) => c.path === '/v1/images').at(-1)!.body.prompt).toContain('A red rope bridge');
    const kept = (await picture(idea))!.picture; w.models.fail = { status: 500, times: 9 }; await you.call('redraw', { idea, scene: 'Something else' }); await w.settled(LONG); w.models.fail = null; expect((await picture(idea))!.picture).toBe(kept); expect(kept).not.toBe(old.picture);
  });
  test('a long book is drawn on ahead of whoever is learning it', async () => {
    const t = await make('Thinking, Fast and Slow'); expect(t.ideas.filter((i) => i.picture)).toHaveLength(18); await w.db.prepare(`UPDATE idea SET taught_at=1 WHERE topic=? AND position<15`).bind(t.id).run();
    await as((ctx) => ensureQuestions(ctx, [t.ideas[14]!.id])); expect((await you.call('topic', { id: t.id })).ideas.filter((i) => i.picture)).toHaveLength(21);
  });
});
