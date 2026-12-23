/** Lessons made before anyone asks. The server's own functions, called from a door that only this test has. */
import { mkdtemp, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { bundleServer } from '../scripts/bundle.mjs';
import { host, root } from '../scripts/host.mjs';
import { models, type Models } from './models.ts';

const MINUTE = 60_000;
let h: Awaited<ReturnType<typeof host>>, db: D1Database, m: Models, state: string, url: string, owner = 0;
const door = async (path: string, body: unknown) => { const r = await fetch(url + path, { method: 'POST', body: JSON.stringify(body) }); if (!r.ok) throw new Error(await r.text()); };
const ensure = (...ideas: string[]) => door('test/ensure', { owner, ideas }), help = (idea: string, said = 'something') => door('test/help', { owner, idea, from: { asked: 'Why?', said, missing: ['the cause'] } }), prepare = (now = Date.now()) => door('test/prepare', { now });
const settled = async () => { for (let i = 0; i < 300; i++) { if (!(await db.prepare(`SELECT 1 FROM job WHERE state IN ('waiting','running')`).first())) return; await new Promise((r) => setTimeout(r, 25)); } throw new Error('still working'); };
const made = async () => { await settled(); return (await db.prepare(`SELECT l.idea, l.kind, l.purpose FROM lesson l JOIN idea i ON i.id=l.idea WHERE l.owner=? AND l.deleted_at=0 ORDER BY i.position, l.kind DESC, l.purpose DESC`).bind(owner).all<{ idea: string; kind: string; purpose: string }>()).results.map((l) => `${l.idea} ${l.kind}${l.purpose === 'help' ? ' help' : ''}`); };
const calls = (name: string) => m.calls.filter((c) => (c.body.response_format as { json_schema?: { name: string } } | undefined)?.json_schema?.name === name).length, sorted = () => m.calls.filter((c) => c.path === '/alpha/decisions').length;

beforeAll(async () => {
  const contents = `import app from './src/server/index.ts'; import { ensureLessons, ensureHelp, prepare } from './src/server/lesson/ahead.ts'; import { backstage } from './src/server/make/jobs.ts';
    export default { ...app, async fetch(request, env, ctx) { const path = new URL(request.url).pathname; if (!path.startsWith('/test/')) return app.fetch(request, env, ctx); const b = await request.json(), later = [], as = b.owner && await backstage(env, b.owner, later);
      if (path === '/test/ensure') await ensureLessons(as, b.ideas); else if (path === '/test/help') await ensureHelp(as, b.idea, b.from); else await prepare(env, b.now); await Promise.all(later); return new Response('ok'); } };`;
  const script = await bundleServer({ contents, resolveDir: root, loader: 'ts' });
  state = await mkdtemp(join(homedir(), '.cache/tmp/scry-test-')); m = await models(); const port = 28_300 + (process.pid % 400); url = `http://localhost:${port}/`;
  h = await host({ port, script, state, mounts: url, quiet: true, env: { MODEL_API: m.url, OPENROUTER_API_KEY: 'test' } }); db = await h.db();
}, 60_000);
afterAll(async () => { await h.stop(); await m.stop(); await rm(state, { recursive: true, force: true }); });
/** Someone new with one topic of six ideas, a word among them. */
beforeEach(async () => {
  owner++; m.calls.length = 0; m.fail = null; m.decide = (id) => (id === 'shows' ? 'mechanism' : id === 'varies' ? 'no' : undefined);
  await db.batch([db.prepare('DELETE FROM lesson_watch'), db.prepare(`INSERT INTO users(id,email,auth_subject,created_at) VALUES(?,?,?,0)`).bind(owner, `p${owner}@example.test`, `s${owner}`), db.prepare(`INSERT INTO subscriptions(user_id,customer_ref,subscription_ref,status,trial_end,period_start,period_end,allowance_micros) VALUES(?,'',?,'trialing',2e9,0,2e9,3000000)`).bind(owner, 'trial:' + owner),
    db.prepare(`INSERT INTO topic(id,owner,title,kind,state,ink,position,created_at,updated_at) VALUES(?,?,'Locks','subject','learning','vermilion',0,1,1)`).bind(`t${owner}`, owner),
    ...[1, 2, 3, 4, 5, 6].map((n) => db.prepare(`INSERT INTO idea(id,owner,topic,title,claim,text,kind,position,created_at,updated_at) VALUES(?,?,?,?,?,'Words.',?,?,1,1)`).bind(`${owner}-${n}`, owner, `t${owner}`, `Idea ${n}`, `Claim ${n}.`, n === 3 ? 'word' : 'concept', n))]);
});
const id = (n: number) => `${owner}-${n}`;

test('the next few ideas get a drawing if they deserve one, and never two', async () => {
  m.decide = (q, _, state) => (q === 'shows' ? (state.idea === 'Idea 2' ? 'nothing' : 'process') : q === 'varies' ? (state.idea === 'Idea 1' ? ['yes', 0.9] : 'no') : undefined);
  await Promise.all([ensure(id(1), id(2), id(3)), ensure(id(1), id(2), id(3))]); expect(await made()).toEqual([`${id(1)} steps`, `${id(1)} play`]);
  const before = m.calls.length; await ensure(id(1), id(2), id(3)); expect(await made()).toHaveLength(2); expect(m.calls.length).toBe(before);      // what was decided is remembered
  expect(calls('steps')).toBe(1);
});

test('a finished topic sets off nothing that costs, and what is added to it later is like any other idea', async () => {
  await db.prepare(`UPDATE idea SET origin='starter:locks/'||position WHERE owner=? AND id<>?`).bind(owner, id(6)).run();
  await ensure(id(1), id(2)); expect(await made()).toEqual([]); expect(m.calls).toEqual([]);
  await ensure(id(1), id(6)); expect(await made()).toEqual([`${id(6)} steps`]);
});

test('no more in a day than someone can learn in one', async () => {
  await ensure(id(1), id(2), id(4)); await ensure(id(4), id(5), id(6)); expect((await made()).filter((l) => l.endsWith('steps'))).toHaveLength(4);
  await db.prepare('UPDATE lesson_need SET steps_at=steps_at-90000000 WHERE owner=?').bind(owner).run(); await ensure(id(6)); expect(await made()).toHaveLength(5);
});

test('new questions are written the evening before they are needed, and only when nothing unseen is near', async () => {
  const now = Date.now(), wrote = async () => { await settled(); return (await db.prepare(`SELECT json_extract(input,'$.idea') idea FROM job WHERE owner=? AND kind='fresh'`).bind(owner).all<{ idea: string }>()).results.map((j) => j.idea).sort(); };
  const has = (n: number, due: number, rungs: [number, number][]) => db.batch([db.prepare('UPDATE idea SET taught_at=1 WHERE id=?').bind(id(n)), db.prepare('INSERT INTO memory(idea,owner,s,f,d,at,due,reps,rung) VALUES(?,?,3,3,5,?,?,2,3)').bind(id(n), owner, now, due),
    ...rungs.map(([rung, asked], k) => db.prepare(`INSERT INTO question(id,owner,idea,kind,prompt,answer,parts,why,rung,body,state,asked,created_at,updated_at) VALUES(?,?,?,'recall',?,'Because.','[]','',?,'{"kind":"recall","accept":[],"long":false}','ready',?,1,1)`).bind(`${id(n)}-q${k}`, owner, id(n), `Why ${n} ${k}?`, rung, asked))]);
  await has(1, now + 1000, [[3, 1], [4, 0]]); await has(2, now + 1000, [[3, 1], [1, 0]]); await has(4, now + 20 * 86_400_000, [[3, 1]]);          // one unseen beside it; none near; not for weeks
  await ensure(id(5)); expect(await wrote()).toEqual([]);
  await prepare(now + 25 * MINUTE); expect(await wrote()).toEqual([id(2)]);
});

test('the last third of the month is left for what they ask for', async () => {
  await db.prepare('UPDATE subscriptions SET period_used_micros=2000000 WHERE user_id=?').bind(owner).run(); await ensure(id(1)); expect(await made()).toEqual([]); expect(m.calls).toEqual([]);
  await db.prepare('UPDATE subscriptions SET period_used_micros=1000000 WHERE user_id=?').bind(owner).run(); await ensure(id(1)); expect(await made()).toEqual([`${id(1)} steps`]);
});

test('a drawing that came out poor is not tried again, and a judge that is away decides nothing', async () => {
  m.chat = (b) => ((b.response_format as { json_schema: { name: string } } | undefined)?.json_schema.name === 'steps' ? { plan: '', steps: [] } : undefined); await ensure(id(1)); expect(await made()).toEqual([]); m.chat = () => undefined;
  await ensure(id(1)); expect(await made()).toEqual([]); expect(calls('steps')).toBe(1);
  m.fail = { status: 503, times: 9 }; await ensure(id(2)); m.fail = null; expect(await made()).toEqual([]); await ensure(id(2)); expect(await made()).toEqual([`${id(2)} steps`]);
});

test('a drawing the model could not be reached for is begun again, a day later', async () => {
  await db.prepare(`INSERT INTO lesson_need(idea,owner,shows,decided_at) VALUES(?,?,'process',1)`).bind(id(1), owner).run();
  m.fail = { status: 503, times: 99 }; await ensure(id(1)); await db.prepare(`UPDATE job SET tries=3 WHERE owner=?`).bind(owner).run(); expect(await made()).toEqual([]); m.fail = null;
  await ensure(id(1)); expect(await made()).toEqual([]);
  await db.prepare('UPDATE lesson_need SET steps_at=steps_at-90000000 WHERE owner=?').bind(owner).run(); await ensure(id(1)); expect(await made()).toEqual([`${id(1)} steps`]);
}, 30_000);

test('tomorrow’s are made once they have gone, for whoever studied, and once', async () => {
  await db.prepare(`UPDATE idea SET taught_at=5 WHERE id=?`).bind(id(1)).run(); await ensure(); await prepare(Date.now() + 5 * MINUTE); expect(await made()).toEqual([]);
  await prepare(Date.now() + 21 * MINUTE); expect(await made()).toEqual([2, 4, 5, 6].map((n) => `${id(n)} steps`));                              // not what they have learned, nor the word
  const before = m.calls.length; await prepare(Date.now() + 60 * MINUTE); expect(await made()).toHaveLength(4); expect(m.calls.length).toBe(before); expect(sorted()).toBe(4);
});

test('someone who is stuck gets another way in, but not a new one every minute', async () => {
  await help(id(1), 'the key pushes them out'); expect(await made()).toEqual([`${id(1)} steps help`]); expect(JSON.stringify(m.calls)).toContain('the key pushes them out');
  await help(id(1)); await help(id(3)); expect(await made()).toHaveLength(1);
  await ensure(id(1)); expect(await made()).toEqual([`${id(1)} steps`, `${id(1)} steps help`]);                                                     // being helped does not count as having been drawn
});

test('the pictures of a lesson go a month after it does, and it comes back as words', async () => {
  const files = await h.files(), put = async (n: number, gone: number) => { const lesson = `l_${owner}x${n}`, file = `f_${owner}x${n}`; await files.put(`files/${file}`, 'x'); await db.batch([db.prepare(`INSERT INTO file(id,owner,name,type,size,created_at) VALUES(?,?,'x','image/png',1,1)`).bind(file, owner), db.prepare('INSERT INTO lesson_scene(file,owner,lesson) VALUES(?,?,?)').bind(file, owner, lesson), db.prepare(`INSERT INTO lesson(id,owner,idea,kind,body,created_at,deleted_at) VALUES(?,?,?,'steps',?,1,?)`).bind(lesson, owner, id(n), JSON.stringify({ kind: 'steps', steps: [{ say: 'So.', scene: `media/file/${file}` }] }), gone)]); return { lesson, file }; };
  const now = Math.floor(Date.now() / 3_600_000) * 3_600_000 + 17 * MINUTE, old = await put(1, now - 31 * 86_400_000), young = await put(2, now - 86_400_000), kept = await put(4, 0); await prepare(now + MINUTE); expect(await files.head(`files/${old.file}`)).not.toBeNull(); await prepare(now);
  expect(await files.head(`files/${old.file}`)).toBeNull(); expect(await db.prepare('SELECT body FROM lesson WHERE id=?').bind(old.lesson).first('body')).toBe('{"kind":"steps","steps":[{"say":"So.","focus":{"x":0.5,"y":0.5,"zoom":1}}]}');
  for (const l of [young, kept]) { expect(await files.head(`files/${l.file}`)).not.toBeNull(); expect(await db.prepare('SELECT 1 FROM file WHERE id=?').bind(l.file).first()).toBeTruthy(); }
});
