/** Engraved lessons: written, drawn one from the other, looked at, kept as files of whoever they are for. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { ROUTES } from '../src/server/models/routes.ts';
import type { Lesson } from '../src/shared/types.ts';
import { MIN, plateOf } from './fixtures/plate.ts';
import { world, type Person, type World } from './world.ts';

let w: World, you: Person, n = 0;
beforeAll(async () => { w = await world(); you = await w.person(); }, 60_000);
afterAll(() => w.stop());
/** How sure the judge is of one of its questions, for each picture in turn. */
let marks: Partial<Record<string, number[]>> = {};
beforeEach(() => { marks = {}; w.models.calls.length = 0; w.models.slow = () => 0; w.models.fail = null; w.models.decide = (id) => (id === 'hand' ? 'engraving' : marks[id]?.length ? ['', marks[id].shift()!] : undefined); });
const idea = async (who = you, title = `Pump ${++n}`) => { const { topic } = await who.call('write_topic', { title, ideas: [{ title, kind: 'concept', claim: 'It works like this.', text: 'A concrete case.', questions: [{ rung: 4, prompt: 'How?', answer: 'Like this' }] }] }); return (await who.call('topic', { id: topic })).ideas[0]!.id; };
const lessons = async (id: string, who = you): Promise<Lesson[]> => (await who.call('idea', { id })).lessons, steps = (l?: Lesson) => { if (l?.body.kind !== 'steps') throw new Error('no steps'); return l.body.steps; };
const drawn = () => w.models.calls.filter((c) => c.path === '/v1/images' && c.body.model === ROUTES.engrave.model), seen = () => w.models.calls.filter((c) => c.body.model === ROUTES.look.model), wrote = (name: string) => w.models.calls.filter((c) => (c.body.response_format as { json_schema?: { name: string } } | undefined)?.json_schema?.name === name).length;
const files = async (who = you) => (await w.db.prepare(`SELECT id, name, size FROM file WHERE owner=? ORDER BY created_at, name`).bind(who.id).all<{ id: string; name: string; size: number }>()).results, stored = async () => (await w.files.list({ prefix: 'files/' })).objects.length;
const undo = async () => you.call('undo', { event: (await w.db.prepare(`SELECT MAX(seq) seq FROM event WHERE op='make_lesson'`).first<number>('seq'))! });

test('each picture is drawn from the one before, looked at, and kept as a file only its owner can open', async () => {
  const id = await idea(); await you.call('make_lesson', { idea: id }); await w.settled(); const made = steps((await lessons(id))[0]);
  expect(made).toHaveLength(4); expect(made.every((s) => /^media\/file\/f_\w+$/.test(s.scene!) && /^media\/file\/f_\w+$/.test(s.night!) && !s.svg)).toBe(true); expect(made[1]!.guess!.options).toHaveLength(3); expect(made[1]!.guess!.options[made[1]!.guess!.right]).toBe('Writing from memory');
  expect(drawn()).toHaveLength(5); expect(seen()).toHaveLength(5); expect(wrote('steps')).toBe(0);                               // four by day, one sheet for the night
  expect(drawn()[0]!.body).toMatchObject({ input_references: [], prompt: expect.stringContaining('A young woman in 1920s clothes') }); expect(drawn()[1]!.body).toMatchObject({ input_references: [{ image_url: { url: expect.stringMatching(/^data:image\/png;base64,/) } }], prompt: expect.stringContaining('next moment') });
  const r = await you.raw(made[0]!.scene!); expect([r.status, r.headers.get('content-type'), r.headers.get('cache-control')]).toEqual([200, 'image/png', expect.stringContaining('private')]); expect((await r.arrayBuffer()).byteLength).toBeGreaterThan(200);
  expect((await (await w.person()).raw(made[0]!.scene!)).status).toBe(404); expect((await fetch(w.url + made[0]!.scene!)).status).toBe(401);
  expect((await files()).map((f) => f.name)).toContain(`Pump ${n}, 1.png`);
});

test('the words are there while the pictures are being drawn', async () => {
  const id = await idea(); w.models.slow = (path) => (path === '/v1/images' ? 120 : 0); await you.call('make_lesson', { idea: id }); let first: Lesson | undefined;
  for (let i = 0; i < 200 && !first; i++) { first = (await lessons(id))[0]; await new Promise((r) => setTimeout(r, 10)); }
  expect(steps(first).map((s) => !!s.say)).toEqual([true, true, true, true]); expect(steps(first).some((s) => !s.scene)).toBe(true); await w.settled();
  const [done] = await lessons(id); expect(done!.id).toBe(first!.id); expect(steps(done).map((s) => s.say)).toEqual(steps(first).map((s) => s.say)); expect(steps(done).every((s) => s.scene && s.night)).toBe(true);
});

test('a picture in doubt is drawn once more, and one that is wrong twice leaves nothing: it becomes a diagram', async () => {
  const id = await idea(), before = await stored(); marks.same = [0.3]; await you.call('make_lesson', { idea: id }); await w.settled(); expect(drawn()).toHaveLength(6); expect(steps((await lessons(id))[0])[0]!.scene).toBeTruthy(); expect(await stored()).toBe(before + 8);
  // Doubted twice, but not for being untrue: the better one stays, and the next doubt costs nothing more.
  const two = await idea(); marks.sound = [0.95, 0.2, 0.3, 0.3]; w.models.calls.length = 0; await you.call('make_lesson', { idea: two }); await w.settled(); expect(drawn()).toHaveLength(6); expect(wrote('steps')).toBe(0);
  const three = await idea(); marks.true = [0.95, 0.01, 0.02]; w.models.calls.length = 0; await you.call('make_lesson', { idea: three }); await w.settled();
  expect(drawn()).toHaveLength(3); expect(await stored()).toBe(before + 16); const [l, ...none] = await lessons(three); expect(none).toEqual([]); expect(steps(l).every((s) => s.svg && !s.scene)).toBe(true);
});

test('one that takes the place of another gives it back: by undoing, also while it is being drawn, and when it fails', async () => {
  const id = await idea(); await you.call('make_lesson', { idea: id }); await w.settled(); const [old] = await lessons(id), had = await stored();
  await you.call('make_lesson', { idea: id }); await w.settled(); const [next] = await lessons(id); expect(next!.id).not.toBe(old!.id); await undo(); expect(await lessons(id)).toEqual([old]); expect((await you.raw(steps(old)[0]!.scene!)).status).toBe(200);
  const now = await stored(); expect(now).toBe(had + 8);
  w.models.slow = (path) => (path === '/v1/images' ? 150 : 0); w.models.calls.length = 0; await you.call('make_lesson', { idea: id }); while (!drawn().length) await new Promise((r) => setTimeout(r, 10)); await undo(); await w.settled(); expect(await lessons(id)).toEqual([old]); expect(drawn().length).toBeLessThan(3); expect(await stored()).toBe(now);
  w.models.slow = () => 0; w.models.chat = (b) => ((b.response_format as { json_schema?: { name: string } } | undefined)?.json_schema?.name === 'steps' ? { plan: '', steps: [] } : undefined); marks.red = [0, 0];
  await you.call('make_lesson', { idea: id }); await w.settled(); w.models.chat = () => undefined; expect(await lessons(id)).toEqual([old]); expect(await stored()).toBe(now);
});

test('a night that will not come out does not spoil the day', async () => {
  const id = await idea(); marks.dark = [0.1, 0.1]; await you.call('make_lesson', { idea: id }); await w.settled(); const made = steps((await lessons(id))[0]); expect(made.map((s) => [!!s.scene, !!s.night])).toEqual(Array(4).fill([true, false])); expect(drawn()).toHaveLength(6);
});

test('when the engraver is away for a while, it goes on from the picture it had got to', async () => {
  const id = await idea(); let away = false; w.models.slow = (path) => { if (path === '/v1/images' && drawn().length === 3 && !away) { away = true; w.models.fail = { status: 503, times: 2 }; } return 0; };
  await you.call('make_lesson', { idea: id }); await w.settled(20_000);
  expect(wrote('scenes')).toBe(1); expect(drawn()).toHaveLength(7); const all = await lessons(id); expect(all).toHaveLength(1); expect(steps(all[0]).every((s) => s.scene && s.night)).toBe(true);
}, 30_000);

test('it goes out with everything else and comes back in, also beside somebody else', async () => {
  const a = await w.person(), id = await idea(a); await a.call('make_lesson', { idea: id }); await w.settled(); const made = steps((await lessons(id, a))[0]), bytes = Buffer.from(await (await a.raw(made[2]!.scene!)).arrayBuffer());
  const zip = await (await a.raw('api/v2/export.zip')).arrayBuffer(), b = await w.person(), up = (await (await b.raw('api/v2/files?name=scry.zip', { method: 'POST', headers: { 'content-type': 'application/zip' }, body: zip })).json()) as { id: string };
  await b.call('import', { file: up.id }); await w.settled(20_000); const theirs = (await b.call('library', {})).topics[0]!.ideas[0]!.id, came = steps((await lessons(theirs, b))[0]);
  expect(came.map((s) => s.say)).toEqual(made.map((s) => s.say)); expect(came[2]!.scene).not.toBe(made[2]!.scene); expect(Buffer.from(await (await b.raw(came[2]!.scene!)).arrayBuffer()).equals(bytes)).toBe(true); expect((await b.raw(came[2]!.night!)).status).toBe(200);
});

test('leaving takes the pictures along', async () => {
  const gone = await w.person(), id = await idea(gone); await gone.call('make_lesson', { idea: id }); await w.settled(); const mine = await files(gone); expect(mine).toHaveLength(8);
  await gone.call('delete_account', { email: gone.email }); for (const f of mine) expect(await w.files.head(`files/${f.id}`)).toBeNull(); expect(await w.db.prepare('SELECT COUNT(*) n FROM lesson_scene WHERE owner=?').bind(gone.id).first('n')).toBe(0);
});

test('fine lines stay fine, cream paper turns white, and red stays red', async () => {
  const { kept, bytes } = await plateOf(); expect(kept.width).toBe(800); const at = (x: number, y: number) => [...kept.data.subarray((y * 800 + x) * 4, (y * 800 + x) * 4 + 3)];
  expect(at(20, 20)).toEqual([255, 255, 255]); expect(at(400, 200)[0]).toBeLessThan(40); const [r, g, b] = at(400, 600) as [number, number, number]; expect(r).toBeGreaterThan(200); expect(Math.max(g, b)).toBeLessThan(90); expect(bytes).toBeLessThan(MIN);
});
