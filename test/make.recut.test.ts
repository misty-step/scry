/** Cutting a text they already have into lines again, without losing what they remember or making any of it look better than it is. */
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import type { MemoryRow } from '../src/server/db/rows.ts';
import { SAID } from '../src/server/make/cut.ts';
import { reciting } from '../src/server/make/heart.ts';
import type { Body, Question } from '../src/shared/types.ts';
import { recallAt } from '../src/shared/memory.ts';
import { TEXTS } from './make/public-texts.ts';
import { world, type Person, type World } from './world.ts';

const DAY = 86_400_000, LONG = 60_000; vi.setConfig({ testTimeout: LONG });
let w: World; const now = Date.now();
beforeAll(async () => { w = await world(); }, LONG);
afterAll(() => w.stop());
const shape = (body: Record<string, unknown>) => (body.response_format as { json_schema?: { name: string } } | undefined)?.json_schema?.name;
const someone = async () => { w.clock(0); const p = await w.person(); await w.db.prepare(`UPDATE subscriptions SET status='active' WHERE user_id=?`).bind(p.id).run(); return p; };
const prose = () => { w.models.chat = (body) => (shape(body) === 'verse' ? { verse: false } : undefined); };

/** How the prayer used to be cut. */
const OLD = ['St.', 'Michael the Archangel, defend us in battle.', 'Be our defense against the wickedness and snares of the Devil.', 'May God rebuke him, we humbly pray, and do thou,', 'O Prince of the heavenly hosts, by the power of God,', 'thrust into hell Satan, and all the evil spirits,', 'who prowl about the world seeking the ruin of souls.', 'Amen.'];
const NEW = ['St. Michael the Archangel, defend us in battle.', 'Be our defense against the wickedness and snares of the Devil.', 'May God rebuke him, we humbly pray,', 'and do thou, O Prince of the heavenly hosts,', 'by the power of God, thrust into hell Satan,', 'and all the evil spirits,', 'who prowl about the world seeking the ruin of souls. Amen.'];
const text = async (p: Person, lines = OLD, title = 'The prayer to Saint Michael') => {
  const all = lines.map((l) => ({ text: l, part: 0, stop: /[.!?]$/.test(l) })), names = lines.map((_, n) => `Line ${n + 1}`);
  const { topic, ideas } = await p.call('write_topic', { title, kind: 'text', start: true, ideas: lines.map((l, n) => ({ title: names[n]!, claim: l, text: l, kind: 'line' as const, glyph: String(n + 1), questions: reciting(all, n, names.slice(0, n + 1), false, SAID).map((d) => ({ prompt: d.prompt, answer: d.answer, parts: d.parts, rung: d.rung, body: d.body })) })) });
  await w.db.prepare(`UPDATE idea SET made_by='scry' WHERE topic=?`).bind(topic).run(); return { topic, ideas };
};
const asked = async (idea: string) => (await w.db.prepare('SELECT * FROM question WHERE idea=? AND deleted_at=0 ORDER BY rung, created_at').bind(idea).all<Record<string, string>>()).results.map((r) => ({ ...r, body: JSON.parse(r.body!) as Extract<Body, { kind: 'recite' }>, parts: JSON.parse(r.parts!) as Question['parts'] })) as unknown as (Question & { body: Extract<Body, { kind: 'recite' }> })[];
const say = async (p: Person, idea: string, line: string, at: number) => { w.clock(at); return p.call('answer', { question: (await asked(idea)).find((q) => q.rung === 3)!.id, reply: { text: line, how: 'typed' } }); };
const memory = (idea: string) => w.db.prepare('SELECT * FROM memory WHERE idea=?').bind(idea).first<MemoryRow & { ours: number }>();
const everything = async (topic: string) => { const of = (sql: string) => w.db.prepare(sql).bind(topic).all().then((r) => r.results); return { ideas: await of(`SELECT id,title,claim,text,glyph,section,position,taught_at,archived_at FROM idea WHERE topic=? AND deleted_at=0 ORDER BY position`), questions: await of(`SELECT q.id,q.idea,q.prompt,q.body,q.answer,q.parts FROM question q JOIN idea i ON i.id=q.idea WHERE i.topic=? AND i.deleted_at=0 AND q.deleted_at=0 ORDER BY q.id`), memories: await of(`SELECT m.* FROM memory m JOIN idea i ON i.id=m.idea WHERE i.topic=? AND i.deleted_at=0 ORDER BY m.idea`), answers: await of('SELECT a.id, a.idea FROM answer a JOIN idea i ON i.id=a.idea WHERE i.topic=? ORDER BY a.id'), bases: await of('SELECT b.* FROM base b JOIN idea i ON i.id=b.idea WHERE i.topic=? AND i.deleted_at=0') }; };
const lines = async (p: Person, topic: string) => (await p.call('topic', { id: topic })).ideas;

describe('the prayer, cut as it used to be', () => {
  test('comes out in lines that make sense, asked for from the first to the last', async () => {
    prose(); const p = await someone(), t = await text(p), r = await p.call('recut', { topic: t.topic }); expect(r).toMatchObject({ lines: 7, was: 8, did: { say: 'Cut “The prayer to Saint Michael” into 7 lines instead of 8' } }); await w.settled(LONG);
    const now = await lines(p, t.topic); expect(now.map((i) => i.claim)).toEqual(NEW); expect(now.map((i) => [i.title, i.glyph])).toEqual(NEW.map((_, n) => [`Line ${n + 1}`, String(n + 1)]));
    for (const [n, i] of now.entries()) { const all = await asked(i.id); expect(all.slice(0, 3).map((q) => [q.prompt, q.body.before, q.body.line, q.body.hide])).toEqual((['some', 'most', 'all'] as const).map((hide) => [n ? 'What comes next?' : 'How does it begin?', NEW[n - 1] ?? '', NEW[n], hide])); for (const q of all) expect(q.parts.map((x) => x.idea)).toEqual(now.slice(n + 1 - q.parts.length, n + 1).map((x) => x.id)); }
    expect((await asked(now[6]!.id)).at(-1)).toMatchObject({ rung: 5, prompt: 'Say all of it from the beginning.', body: { line: NEW.join('\n') } });
    // Doing it again finds nothing to do, beyond the notes that Scry wrote.
    await w.db.prepare(`UPDATE idea SET text=claim WHERE topic=?`).bind(t.topic).run(); const again = await p.call('recut', { topic: t.topic }); expect(again).toEqual({ topic: t.topic, lines: 7, was: 7 });
  });

  test('keeps answers, strength and due dates, and never makes a line look better known; undo puts all of it back', async () => {
    prose(); const p = await someone(), t = await text(p);
    // Everything up to the sixth line was learned; the third day some of it was missed.
    for (const [n, l] of OLD.slice(0, 6).entries()) await say(p, t.ideas[n]!, l, now + n * 60_000);
    for (const [n, l] of OLD.slice(0, 6).entries()) await say(p, t.ideas[n]!, n === 3 ? 'something else' : l, now + 2 * DAY + n * 60_000);
    await say(p, t.ideas[1]!, OLD[1]!, now + 6 * DAY); w.clock(now + 7 * DAY);
    const before = await everything(t.topic), had = await Promise.all(t.ideas.map(memory)), r = await p.call('recut', { topic: t.topic }), after = await lines(p, t.topic); expect(after.map((i) => i.claim)).toEqual(NEW);
    const from = [[0, 1], [2], [3], [3, 4], [4, 5], [5], [6, 7]], held = await Promise.all(after.map((i) => memory(i.id)));
    for (const [n, olds] of from.entries()) for (const o of olds) for (const at of [7, 8, 20, 90, 400].map((d) => now + d * DAY)) {
      const m = held[n], was = had[o]; if (!m) continue; expect(was, `line ${n + 1}`).toBeTruthy();
      expect(recallAt(m as never, at)).toBeLessThanOrEqual(recallAt(was as never, at) + 1e-9); expect(m.due).toBeLessThanOrEqual(was!.due); expect(m.solid).toBeLessThanOrEqual(was!.solid); expect(m.rung).toBeLessThanOrEqual(was!.rung); expect(m.misses).toBeGreaterThanOrEqual(was!.misses);
    }
    // What was learned is still learned, and what was not is not.
    expect(held.map((m) => !!m)).toEqual([true, true, true, true, true, true, false]);
    // The idea with most of the words goes on, with its own answers and those of the line it took in.
    expect(after[0]!.id).toBe(t.ideas[1]); expect(after[1]!.id).toBe(t.ideas[2]); expect(await memory(after[1]!.id)).toEqual(had[2]);
    expect((await p.call('idea', { id: after[0]!.id })).answers).toHaveLength(5); expect((await w.db.prepare('SELECT COUNT(*) n FROM answer a JOIN idea i ON i.id=a.idea WHERE i.topic=? AND i.deleted_at=0').bind(t.topic).first<number>('n'))).toBe(13);
    await w.settled(LONG);

    // The next answer goes on from there, not from the longer history of its larger half.
    const start = (await memory(after[0]!.id))!, given = await say(p, after[0]!.id, NEW[0]!, now + 9 * DAY); expect(given.outcome).toBe('right'); const next = (await memory(after[0]!.id))!; expect(next.reps).toBe(start.reps + 1); expect(next.s).toBeGreaterThan(start.s);
    // Taking that answer back leads to where the cut left it.
    await p.call('overrule', { answer: given.id, outcome: 'void' }); expect(await memory(after[0]!.id)).toEqual(start);

    await p.call('undo', { event: r.did!.event }); const back = await everything(t.topic); expect(back.ideas).toEqual(before.ideas); expect(back.questions).toEqual(before.questions); expect(back.answers.filter((a) => a.id !== given.id)).toEqual(before.answers); expect(back.memories).toEqual(before.memories); expect(back.bases).toEqual([]);
  });

  test('a long line cut in two is remembered in both halves; answers given since outlive an undo', async () => {
    prose(); const p = await someone(), long = ['Be our defense against the wickedness and snares of the Devil. May God rebuke him, we humbly pray, and mercifully hear us.', 'Amen to all of that.'], t = await text(p, long, 'One long line'); await say(p, t.ideas[0]!, long[0]!, now); await say(p, t.ideas[0]!, long[0]!, now + 3 * DAY);
    const was = (await memory(t.ideas[0]!))!, r = await p.call('recut', { topic: t.topic }), after = await lines(p, t.topic); expect(after.length).toBeGreaterThan(2); const halves = after.slice(0, -1); expect(halves.map((i) => i.id)).toContain(t.ideas[0]);
    for (const i of halves) expect(await memory(i.id)).toMatchObject({ s: was.s, at: was.at, due: was.due, reps: was.reps }); expect(await memory(after.at(-1)!.id)).toBeNull();
    const kept = halves.find((i) => i.id === t.ideas[0])!, given = await say(p, kept.id, kept.claim, now + 8 * DAY); expect(given.outcome).toBe('right'); const since = (await memory(kept.id))!; expect(since.reps).toBe(3);
    await p.call('undo', { event: r.did!.event }); expect(await memory(t.ideas[0]!)).toMatchObject({ reps: 3, at: since.at }); expect((await lines(p, t.topic)).map((i) => i.claim)).toEqual(long);
  });

  test('a known line that takes in a last word nobody was asked for is asked again at once, not forgotten', async () => {
    prose(); const p = await someone(), t = await text(p); for (const day of [0, 2, 8]) for (const [n, l] of OLD.slice(0, 7).entries()) await say(p, t.ideas[n]!, l, now + day * DAY + n * 60_000);
    const was = (await memory(t.ideas[6]!))!; expect(was.solid).toBe(1); w.clock(now + 9 * DAY); expect(was.due).toBeGreaterThan(now + 9 * DAY); expect(await memory(t.ideas[7]!)).toBeNull(); await p.call('recut', { topic: t.topic });
    const last = (await lines(p, t.topic)).at(-1)!, m = (await memory(last.id))!; expect(last).toMatchObject({ id: t.ideas[6], claim: NEW[6] }); expect(m).toMatchObject({ s: was.s, reps: was.reps, solid: 0 }); expect(m.due).toBeLessThanOrEqual(now + 9 * DAY + LONG);
    const { steps } = await p.call('study', { topic: t.topic, n: 6 }); expect(steps.map((x) => x.idea.id)).toContain(last.id);
    await say(p, last.id, NEW[6]!, now + 9 * DAY + 60_000); const next = (await memory(last.id))!; expect(next.solid).toBe(1); expect(next.reps).toBe(was.reps + 1); expect(next.due).toBeGreaterThan(now + 10 * DAY);
  });

  test('a study session goes straight on', async () => {
    prose(); const p = await someone(), t = await text(p); for (const [n, l] of OLD.slice(0, 4).entries()) await say(p, t.ideas[n]!, l, now + n * 60_000);
    w.clock(now + 2 * DAY); await p.call('recut', { topic: t.topic }); const { steps } = await p.call('study', { topic: t.topic, n: 6 }), ids = new Set((await lines(p, t.topic)).map((i) => i.id)); expect(steps.length).toBeGreaterThan(0); for (const s of steps) expect(ids.has(s.idea.id)).toBe(true);
  });
});

test('the lines of a poem stay as they are; only what Scry noted beside them is written again', async () => {
  const p = await someone(), poem = ['So much depends', 'upon', 'a red wheel', 'barrow'], t = await text(p, poem, 'A poem'); w.models.chat = (body) => (shape(body) === 'verse' ? { verse: true } : undefined);
  await w.db.prepare(`UPDATE idea SET text=claim||char(10)||char(10)||'Upon means on.' WHERE id IN (?,?)`).bind(t.ideas[1], t.ideas[2]).run(); await p.call('edit', { id: t.ideas[2]!, text: 'a red wheel\n\nMine to keep.' });
  const before = await everything(t.topic), r = await p.call('recut', { topic: t.topic }); expect(r).toMatchObject({ lines: 4, was: 4, did: { say: 'The lines of “A poem” are fine as they are. Writing the notes again' } }); await w.settled(LONG);
  const after = await everything(t.topic); expect(after.ideas.map((i) => i.claim)).toEqual(poem); expect(after.ideas.map((i) => i.text)).toEqual(['So much depends', 'upon', 'a red wheel\n\nMine to keep.', 'barrow']); expect(after.questions).toEqual(before.questions);
  await p.call('undo', { event: r.did!.event }); expect((await everything(t.topic)).ideas).toEqual(before.ideas);
});

test('an old note stays until its new one is here, and for good when no model answers or somebody changed it', async () => {
  const p = await someone(), t = await text(p, NEW), noted = NEW.map((l) => `${l}\n\nAn old note.`), notes = async () => (await everything(t.topic)).ideas.map((i) => i.text), glossed = (body: Record<string, unknown>) => (shape(body) === 'gloss' ? { lines: NEW.map((_, n) => ({ n: n + 1, note: n === 3 ? 'Hosts: armies.' : '', know: 20, scene: 'a red bell' })) } : undefined);
  await w.db.prepare(`UPDATE idea SET text=claim||char(10)||char(10)||'An old note.' WHERE topic=?`).bind(t.topic).run(); w.models.chat = (body) => (shape(body) === 'verse' ? { verse: false } : shape(body) === 'gloss' ? { lines: 'nonsense' } : undefined);
  await p.call('recut', { topic: t.topic }); await w.settled(LONG); expect(await notes()).toEqual(noted);
  w.models.chat = (body) => (shape(body) === 'verse' ? { verse: false } : glossed(body)); const r = await p.call('recut', { topic: t.topic }); await w.settled(LONG); expect(await notes()).toEqual(NEW.map((l, n) => (n === 3 ? `${l}\n\nHosts: armies.` : l)));
  await p.call('undo', { event: r.did!.event }); expect(await notes()).toEqual(noted);
  // The same when the lines move: undo brings back the note of a line that stayed as it was.
  const o = await text(p); await w.db.prepare(`UPDATE idea SET text=claim||char(10)||char(10)||'An old note.' WHERE topic=?`).bind(o.topic).run(); const before = await everything(o.topic), moved = await p.call('recut', { topic: o.topic }); await w.settled(LONG);
  expect((await everything(o.topic)).ideas.map((i) => i.text)).toEqual(NEW.map((l, n) => (n === 3 ? `${l}\n\nHosts: armies.` : l))); await p.call('undo', { event: moved.did!.event }); expect((await everything(o.topic)).ideas).toEqual(before.ideas);
});

test('lines they choose themselves, by an agent too, as long as the words are the same', async () => {
  prose(); const p = await someone(), a = await p.agent(), t = await text(p), mine = ['St. Michael the Archangel,', 'defend us in battle.', 'Be our defense', 'against the wickedness and snares of the Devil.', 'May God rebuke him, we humbly pray,', 'and do thou, O Prince of the heavenly hosts,', 'by the power of God,', 'thrust into hell Satan, and all the evil spirits,', 'who prowl about the world', 'seeking the ruin of souls. Amen.'];
  await expect(a.call('recut', { topic: t.topic, lines: mine.slice(1) })).rejects.toMatchObject({ code: 'bad_input', message: 'Those lines do not add up to the text.' }); expect((await lines(p, t.topic)).map((i) => i.claim)).toEqual(OLD);
  expect(await a.call('recut', { topic: t.topic, lines: mine })).toMatchObject({ lines: 10, was: 8 }); expect((await lines(p, t.topic)).map((i) => i.claim)).toEqual(mine);
});

test('what it will not do', async () => {
  prose(); const p = await someone(), other = await someone(), t = await text(p), subject = await p.call('write_topic', { title: 'Doors', ideas: [{ title: 'A door', claim: 'The door is green.', text: 'It is.', questions: [{ prompt: 'What color is the door?', answer: 'green' }] }] });
  await expect(other.call('recut', { topic: t.topic })).rejects.toMatchObject({ code: 'not_found' }); await expect(p.call('recut', { topic: subject.topic })).rejects.toMatchObject({ code: 'bad_input' });
});

test('in another language it goes on asking in that language', async () => {
  prose(); const p = await someone(), es = ['En un lugar de la Mancha, de cuyo nombre', 'no quiero acordarme, no ha mucho tiempo que vivía un hidalgo.', 'Fin.'], t = await text(p, es, 'Don Quijote');
  await w.db.prepare(`UPDATE question SET prompt=CASE prompt WHEN 'What comes next?' THEN '¿Qué sigue?' WHEN 'How does it begin?' THEN '¿Cómo empieza?' WHEN 'Say all of it from the beginning.' THEN 'Dilo todo.' WHEN 'Say the first 2 lines.' THEN 'Di la frase entera.' ELSE prompt END WHERE idea IN (SELECT id FROM idea WHERE topic=?)`).bind(t.topic).run(); await w.db.prepare(`UPDATE idea SET title=replace(title,'Line','Línea') WHERE topic=?`).bind(t.topic).run();
  w.models.chat = (body) => (shape(body) === 'verse' ? { verse: false } : shape(body) === 'phrases' ? { say: { ...SAID, first: 'Di las primeras {n} líneas.', sentence: 'Di la frase entera.' } } : undefined);
  await p.call('recut', { topic: t.topic }); const now = await lines(p, t.topic); expect(now[1]!.title).toBe('Línea 2'); const all = (await Promise.all(now.map((i) => asked(i.id)))).flat().map((q) => q.prompt); expect(all.length).toBeGreaterThan(now.length * 3); for (const q of all) expect(q).toMatch(/^(?:¿Cómo empieza\?|¿Qué sigue\?|Dilo todo\.|Di las primeras \d líneas\.|Di la frase entera\.)$/); expect(all.some((q) => q.startsWith('Di las primeras'))).toBe(true);
});
