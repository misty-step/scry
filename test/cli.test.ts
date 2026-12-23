/** The parts of the `scry` command that need no Scry: reading a command line, fitting text and pictures to a terminal, typing, and the course of a session. */
import { readFileSync, readdirSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { describe, expect, test } from 'vitest';
import { empty, lay, type } from '../src/cli/field.ts';
import { inputFrom, moment } from '../src/cli/flags.ts';
import { Keys, type Key } from '../src/cli/keys.ts';
import { lettered, painted } from '../src/cli/picture.ts';
import type { Op, Schema } from '../src/cli/ops.ts';
import { put, spot, typed } from '../src/cli/study/put.ts';
import { Session, type Act, type Asked, type End, type Heard, type Stage } from '../src/cli/study/session.ts';
import { told } from '../src/cli/study/told.ts';
import { ascii, cut, Terminal, widthOf, wrap } from '../src/cli/terminal.ts';
import { Trouble } from '../src/cli/trouble.ts';
import type { Result, Step, Study } from '../src/shared/types.ts';
import { terminal } from './cli.terminal.ts';

const root = fileURLToPath(new URL('..', import.meta.url)), NOW = Date.UTC(2026, 9, 1, 15);

describe('starting', () => {
  test('loads only what it needs, all of which Node can read as it is written', async () => {
    const { metafile } = await build({ entryPoints: [root + 'src/cli/main.ts'], bundle: true, metafile: true, write: false, platform: 'node', format: 'esm', splitting: true, outdir: 'out', logLevel: 'silent' }), files = Object.keys(metafile.inputs);
    expect(files.filter((f) => f.includes('node_modules') && !/ts-fsrs|srs-kit/.test(f))).toEqual([]); expect(files.filter((f) => /src\/server\//.test(f))).toEqual([]);
    for (const f of files.filter((f) => f.endsWith('.ts'))) expect(() => stripTypeScriptTypes(readFileSync(root + f, 'utf8'), { mode: 'strip' }), f).not.toThrow();
    // Before the first word is printed nothing but these is read.
    const first = Object.values(metafile.outputs).find((o) => o.entryPoint?.endsWith('main.ts'))!, chunks = [first, ...first.imports.filter((i) => i.kind === 'import-statement' && !i.external).map((i) => metafile.outputs[i.path]!)]; expect(chunks.reduce((n, c) => n + c.bytes, 0)).toBeLessThan(60_000);
  });
  test('names every file it consists of in the package', () => expect(readdirSync(root + 'bin')).toEqual(['scry', 'scry.mjs']));
});

describe('a command line', () => {
  const op = (properties: Record<string, Schema>, required: string[] = []): Op => ({ name: 'thing', summary: '', detail: '', writes: true, core: true, input: { type: 'object', properties, required } }), none = { read: async (f: string) => (f === '-' ? '{"title":"Piped"}' : `text of ${f}`) }, read = (o: Op, ...args: string[]) => inputFrom(o, args, none);
  const topic = op({ id: { type: 'string' }, title: { type: 'string' }, keep: { type: 'number', enum: [0.8, 0.9, 0.95] }, by: { type: 'integer', description: 'Date to know it by, Unix ms' }, state: { type: 'string', enum: ['learning', 'queued', 'paused'] }, start: { type: 'boolean' }, limit: { type: 'integer' } }, ['id']);

  test('words go to what is needed, flags to what they name', async () => {
    expect(await read(topic, 't_1', '--title', 'How storms work', '--start')).toEqual({ id: 't_1', title: 'How storms work', start: true });
    expect(await read(topic, '--title=A = B', 't_1', '--no-start')).toEqual({ id: 't_1', title: 'A = B', start: false });
    expect(await read(op({ q: { type: 'string' } }, ['q']), 'why', 'is', 'thunder', 'late?')).toEqual({ q: 'why is thunder late?' });
    expect(await read(op({ ids: { type: 'array', items: { type: 'string' } } }, ['ids']), 'i_aaaaaaaaaa,i_bbbbbbbbbb', 'i_cccccccccc')).toEqual({ ids: ['i_aaaaaaaaaa', 'i_bbbbbbbbbb', 'i_cccccccccc'] });
    expect(await read(op({ question: { type: 'string' }, reply: { type: 'object', properties: { text: { type: 'string' }, how: { type: 'string', enum: ['typed', 'gave_up'] }, pick: { type: 'array', items: { type: 'number' } } } } }, ['question', 'reply']), 'q_1', 'ice', 'and', 'hail', '--how', 'typed', '--pick', '1,-2.5')).toEqual({ question: 'q_1', reply: { text: 'ice and hail', how: 'typed', pick: [1, -2.5] } });
  });
  test('values are what someone would write', async () => {
    const { by, ...rest } = await read(topic, 't_1', '--keep', '95%', '--state', 'pau', '--by', '2027-03-01', '--limit', '5'); expect(rest).toEqual({ id: 't_1', keep: 0.95, state: 'paused', limit: 5 }); expect(new Date(by as number)).toEqual(new Date(2027, 2, 1));
    expect(await read(topic, 't_1', '--by', 'never')).toEqual({ id: 't_1', by: 0 }); expect(await read(topic, 't_1', '--title', '@notes.md')).toEqual({ id: 't_1', title: 'text of notes.md' }); expect(await read(topic, 't_1', '--input', '-')).toEqual({ id: 't_1', title: 'Piped' });
    expect(moment('in 3 weeks', NOW)).toBe(NOW + 21 * 86_400_000); expect(moment('2 days ago', NOW)).toBe(NOW - 2 * 86_400_000); expect(moment('1 March 2027')).toBe(new Date(2027, 2, 1).getTime()); expect(moment('someday')).toBeNull();
  });
  test('a mistake is named, with what would do', async () => {
    const wrong = async (...args: string[]) => { const e = await read(topic, ...args).then(() => null, (e: Trouble) => e); return [e?.exit, `${e?.message} ${e?.fix}`]; };
    expect(await wrong('t_1', '--state', 'gone')).toEqual([2, '--state is one of learning, queued, paused. ']); expect((await wrong('t_1', '--limit', 'x'))[1]).toMatch('--limit is a number.'); expect((await wrong('t_1', '--by', 'someday'))[1]).toMatch('like “1 March 2027”');
    expect((await wrong('t_1', '--colour', 'red'))[1]).toMatch(/^thing has no --colour\. It takes --id, --title/); expect((await wrong())[1]).toMatch(/^thing needs id/); expect((await wrong('t_1', '--title'))[1]).toMatch('--title needs a value.');
  });
});

describe('text in a terminal', () => {
  test('is never wider than it, whatever it is written in', () => {
    const texts = ['Lightning heats air to 30,000 °C, so it expands faster than sound.', '空気は約三万度まで熱せられ、音より速く膨張する。', 'Donaudampfschifffahrtsgesellschaftskapitänsmützenabzeichen am Hut', 'e\u0301e\u0301e\u0301 👩‍🚀 fly', 'one\n\n  two'];
    for (const text of texts) for (const width of [7, 24, 60]) { const lines = wrap(text, width); for (const l of lines) expect(widthOf(l), l).toBeLessThanOrEqual(width); expect(lines.join('').replace(/\s/g, '')).toBe(text.replace(/\s/g, '')); expect(widthOf(cut(text.split('\n')[0]!, width))).toBeLessThanOrEqual(width); }
  });
  test('uses only letters the terminal has', () => {
    expect(ascii('“Ice” — naïve, 5 × 3 ≈ 15 ● ⣿')).toBe('"Ice" - naive, 5 x 3 ~ 15 * @'); const p = terminal({ tty: true, env: { LANG: 'C' } }), t = new Terminal(p.io); t.line('“Bogotá”…'); expect(p.screen().trim()).toBe('"Bogota"...');
  });
  test('has colour only where it can be seen, and never when asked not to', () => {
    const of = (o: Parameters<typeof terminal>[0]) => new Terminal(terminal(o).io), tty = true;
    expect(of({ tty }).color).toBe(24); expect(of({ tty, env: { NO_COLOR: '1' } }).color).toBe(0); expect(of({ tty, env: { TERM: 'dumb' } })).toMatchObject({ color: 0, live: false }); expect(of({}).color).toBe(0); expect(of({ env: { FORCE_COLOR: '2' } }).color).toBe(8); expect(of({ tty, env: { COLORTERM: '', TERM: 'xterm' } }).color).toBe(4);
    expect(of({ tty, env: { COLORFGBG: '0;15' } }).dark).toBe(false); expect(of({ tty, env: { COLORFGBG: '15;0' } }).dark).toBe(true); expect(of({}).tint('viridian', 'x')).toBe('x');
  });
  test('a letter becomes a picture that fits', () => {
    const t = new Terminal(terminal().io), rows = painted(lettered('C', 40, 40)!, t, 'ochre'); expect(rows).toHaveLength(10); for (const r of rows) expect(widthOf(r)).toBeLessThanOrEqual(20); expect(rows.join('').match(/[\u2801-\u28ff]/g)!.length).toBeGreaterThan(30);
    // Open on the right, as a C is.
    const middle = rows[5]!.padEnd(20); expect(middle.slice(0, 8)).toMatch(/[\u2801-\u28ff]/); expect(middle.slice(14)).not.toMatch(/[\u2801-\u28ff]/); expect(lettered('漢', 40, 40)).toBeNull();
  });
});

describe('typing', () => {
  const keys = async (text: string): Promise<Key[]> => { const p = terminal({ tty: true }), k = new Keys(p.io), out: Key[] = []; p.type(text); await new Promise((r) => setTimeout(r, 90)); while (k.pressed) out.push(await k.next()); k.close(); return out; };
  const after = async (text: string, from = empty()) => (await keys(text)).reduce((it, k) => type(it, k) ?? it, from);
  test('does what every shell does', async () => {
    expect(await after('ice hail')).toEqual({ text: 'ice hail', at: 8 }); expect((await after('ice hail\x17snow')).text).toBe('ice snow'); expect(await after('hail\x01ice \x05!')).toEqual({ text: 'ice hail!', at: 9 });
    expect((await after('ac\x1b[Db')).text).toBe('abc'); expect((await after('one two\x1b[1;5D\x7f')).text).toBe('onetwo'); expect((await after('nai\u0308\x7fïve')).text).toBe('naïve'); expect((await after('👩‍🚀x\x1b[D\x7f')).text).toBe('x');
    expect((await after('\x1b[200~two\r\nlines\x1b[201~')).text).toBe('two lines');
  });
  test('knows its keys apart from what a terminal answers', async () => { expect((await keys('\x1b[A\x1bOB\x1b[3~\r\x03')).map((k) => (k.ctrl ? '^' : '') + k.name)).toEqual(['up', 'down', 'delete', 'enter', '^c']); expect((await keys('\x1b')).map((k) => k.name)).toEqual(['escape']); expect(await keys('\x1b]11;rgb:0/0/0\x07\x1b[?62;22c')).toEqual([]); });
  test('long answers take as many lines as they need, and the caret stays in them', () => {
    const text = 'Air heated by lightning expands faster than sound can carry it away'; for (let at = 0; at <= text.length; at++) { const l = lay({ text, at }, 20); expect(l.lines.join('')).toBe(text); expect(l.row).toBeLessThan(l.lines.length); expect(l.col).toBeLessThanOrEqual(20); } expect(lay(empty('x'.repeat(20)), 20)).toMatchObject({ row: 1, col: 0 });
  });
});

const question = (body: object, more: object = {}) => ({ id: 'q_1', prompt: 'What makes the sound of thunder?', rung: 3 as const, body, ...more });
describe('what is typed as an answer', () => {
  const give = (body: object, text: string) => typed(put(question(body), 'today'), text);
  test('a choice is its number, its letter or its words, and is sent as it is stored', () => {
    const p = put(question({ kind: 'choose', options: ['Ice', 'Sand', 'Smoke', 'Rain'] }), 'today'), seen = p.choices.map((c) => c.text); expect([...seen].sort()).toEqual(['Ice', 'Rain', 'Sand', 'Smoke']);
    p.choices.forEach((c, i) => { const want = { text: c.text, how: 'chosen', pick: [['Ice', 'Sand', 'Smoke', 'Rain'].indexOf(c.text)] }; expect(typed(p, String(i + 1))).toEqual(want); expect(typed(p, 'abcd'[i]!)).toEqual(want); }); expect(typed(p, '7')).toEqual({ again: 'Choose 1 to 4.' }); expect(typed(p, 'ice, I think')).toEqual({ text: 'ice, I think', how: 'typed' });
    // The right one is stored first, so an order that never changed would give it away.
    expect(new Set(Array.from({ length: 24 }, (_, n) => put({ ...question({ kind: 'choose', options: ['Ice', 'Sand', 'Smoke'] }), id: `q_${n}` }, 'today').choices.findIndex((c) => !c.stored))).size).toBe(3);
  });
  test('an order is the numbers in order; a place is latitude and longitude', () => {
    const p = put(question({ kind: 'order', items: ['a', 'b', 'c'] }), 'today'); expect(typed(p, '3 1 2')).toEqual({ text: [p.items[2], p.items[0], p.items[1]].join('\n'), how: 'ordered' }); expect(typed(p, '312')).toEqual(typed(p, '3, 1, 2')); expect(typed(p, '1 1 2')).toHaveProperty('again');
    expect(spot('48.9 N, 2.3 E')).toEqual([2.3, 48.9]); expect(spot('33.9° S 70.7° W')).toEqual([-70.7, -33.9]); expect(spot('95, 2')).toBeNull(); expect(give({ kind: 'place', on: 'world' }, 'Paris')).toHaveProperty('again'); expect(give({ kind: 'estimate' }, 'about 5 km')).toEqual({ text: 'about 5 km', how: 'set' });
  });
});

const result = (more: Partial<Result> = {}): Result => ({ id: 'a_1', question: 'q_1', idea: 'i_1', outcome: 'right', parts: [], note: '', by: 'model', sure: 0.9, answer: 'Air expanding faster than sound', why: 'The channel is as wide as a thumb.', at: NOW, recall: 0.9, due: NOW + 3 * 86_400_000, memory: null, ...more }) as unknown as Result;
test('how it went: what was had, what was missed, and when it comes back', () => {
  const t = new Terminal(terminal().io), p = put(question({ kind: 'recall' }), 'today'), of = (r: Partial<Result>, said = 'hot air', more = {}) => told(t, { result: result(r), put: p, said, gaveUp: false, ink: 'ochre', ...more }).join('\n'), parts = [{ says: 'The air is heated suddenly', core: true, got: 'yes' as const }, { says: 'It expands as a shock wave', core: true, got: 'no' as const }];
  expect(of({})).toBe('Right.\n\nAir expanding faster than sound\n\nThe channel is as wide as a thumb.\n\nBack in 3 days'); expect(of({ outcome: 'close', parts, note: 'It has to be sudden.' })).toBe('Close.\nYou said “hot air”\n\nAir expanding faster than sound\n\n● The air is heated suddenly\n○ It expands as a shock wave\n\nIt has to be sudden.\n\nBack in 3 days');
  expect(of({ outcome: 'miss', again: true }, '', { gaveUp: true })).toMatch(/^Not yet\.\n\nAir[^]*Again in a few minutes$/); expect(of({ outcome: 'miss' }, '', { gaveUp: true })).toMatch(/Back in 3 days$/); expect(of({ outcome: 'miss', diff: [{ is: 'same', text: 'I met a' }, { is: 'extra', text: 'man' }, { is: 'missing', text: 'traveller' }] }, 'I met a man', { put: put(question({ kind: 'recite', before: '', hide: 'all' }), 'today') })).toContain('I met a (man) [traveller]');
});

// ── A session, without a screen or a Scry ────────────────────────────────────

const card = { id: 'i_1', title: 'Air Exploding Outward', claim: 'Air expands.', picture: null, glyph: '' }, topicOf = { id: 't_1', title: 'Storms', ink: 'ochre', kind: 'subject', keep: 0.9 };
const asks = (id: string, body: object = { kind: 'recall' }): Step => ({ do: 'ask', because: 'due', idea: { id: `i_${id}`, topic: 't_1' }, topic: topicOf, question: { ...question(body), id } }) as unknown as Step, teaches = (id: string): Step => ({ do: 'learn', key: id, because: 'new', idea: { ...card, id }, topic: topicOf, lesson: null, text: 'One.\n\nTwo.', guess: null, prove: null }) as unknown as Step;
/** Plays a session: `plan` is what Scry would say to do next, and `heard` what the person does. */
function play(plan: () => Step[], person: { ask(it: Asked): Heard; tell?: () => Act; teach?: () => 'learned' | 'known'; enter?: () => boolean; /** Nobody: a file is being read. */ gone?: boolean }, other: Record<string, (input: any) => unknown> = {}) {
  const calls: [string, any][] = [], seen: string[] = [], today = () => ({ minutes: 3, spent: 1, answered: 1, learned: 0, kept: [], left: plan().length, next: 0, offer: null });
  const api = { url: 'http://localhost/', token: 'x', send: () => { throw new Error('nothing to send'); }, call: async (name: string, input: any) => { calls.push([name, input]); const f = other[name]; if (f) return f(input); return name === 'study' ? { steps: plan(), today: today() } as unknown as Study : name === 'idea' ? { ...card, id: input.id, questions: [], lessons: [] } : name === 'answer' ? result({ question: input.question, idea: input.question.replace('q', 'i') }) : { ok: true }; } };
  const stage: Stage = {
    person: !person.gone, draft: 'half an ans', ask: async (it) => { seen.push(`ask ${it.put.id}${it.note ? ` (${it.note})` : ''}`); return person.ask(it); }, wait: (w) => w, tell: async (it) => { seen.push(`tell ${it.result.outcome}`); return person.tell?.() ?? 'next'; }, teach: async (it) => { seen.push(`teach ${it.says.join('|')}`); return { do: person.teach?.() ?? 'learned', took: 5 }; },
    line: async () => null, stream: async (from) => { for await (const bit of from) seen.push(bit); }, note: (n) => { seen.push(n); }, enter: async () => person.enter?.() ?? true, turn: () => { seen.push('turn'); }, end: async (it: End) => { seen.push(it.heading, ...it.notes); return false; }, close: () => {},
  };
  return { calls, seen, session: new Session(api as never, stage, { grains: async () => null, dots: async () => null } as never, { drawn: true }) };
}
describe('a session', () => {
  const says = (text: string) => ({ typed: text, took: 900 });
  test('teaches and asks until Scry has nothing more, and what cannot be asked here is said', async () => {
    const left = [teaches('i_9'), asks('q_1'), asks('q_2', { kind: 'draw' })], { session, seen, calls } = play(() => left, { ask: () => { left.shift(); return says('hot air'); }, teach: () => { left.shift(); return 'learned'; } });
    expect(await session.run()).toMatchObject({ answered: 1, done: true, open: null }); expect(seen).toEqual(['teach One.|Two.', 'turn', 'ask q_1', 'tell right', 'turn', 'That is all for today.', 'One more needs the app, to draw, listen or point: http://localhost/study']); expect(calls.find(([n]) => n === 'learned')![1]).toEqual({ idea: 'i_9', took: 5 });
  });
  test('an answer is sent again after the connection breaks, and counts once', async () => {
    let tries = 0; const left = [asks('q_1')], { session, seen, calls } = play(() => left, { ask: () => says('hot air') }, { answer: (i) => { if (!tries++) throw new Trouble(7, 'Scry does not answer at http://localhost/'); left.pop(); return result({ question: i.question }); } });
    expect(await session.run()).toMatchObject({ answered: 1, done: true }); expect(seen[1]).toBe('Scry does not answer at http://localhost/. Enter to send it again.'); const keys = calls.filter(([n]) => n === 'answer').map(([, i]) => i.key); expect(keys).toHaveLength(2); expect(keys[0]).toBe(keys[1]);
    // In a pipe the next line is the next answer, so there is nothing to wait for.
    await expect(play(() => [asks('q_1')], { ask: () => says('hot air'), gone: true }, { answer: () => { throw new Trouble(7, 'Scry does not answer at http://localhost/'); } }).session.run()).rejects.toMatchObject({ exit: 7, left: { open: { question: 'q_1' } } });
  });
  test('whoever leaves in the middle comes back to the same question, with what they had typed', async () => {
    const { session } = play(() => [asks('q_1')], { ask: () => { throw new Error('gone'); } }); await expect(session.run()).rejects.toMatchObject({ left: { answered: 0, done: false, open: { question: 'q_1', draft: 'half an ans' }, left: 1 } });
  });
  test('“I know this” is asked something harder, and taught after all when it is not so', async () => {
    const left = [teaches('i_9')], hard = [{ ...question({ kind: 'choose', options: ['a', 'b'] }), id: 'q_easy', rung: 1 }, { ...question({ kind: 'recall' }), id: 'q_hard', rung: 4 }]; let first = true;
    const { session, seen, calls } = play(() => left, { ask: () => says('no idea'), teach: () => { if (first) { first = false; return 'known'; } left.pop(); return 'learned'; } }, { idea: () => ({ ...card, questions: hard, lessons: [] }), answer: (i) => result({ question: i.question, outcome: 'miss' }) });
    await session.run(); expect(seen.slice(0, 5)).toEqual(['teach One.|Two.', 'turn', 'ask q_hard', 'tell miss', 'turn']); expect(seen[5]).toBe('teach One.|Two.'); expect(calls.find(([n]) => n === 'answer')![1]).toMatchObject({ already: true, reply: { text: 'no idea', how: 'typed' } });
    // Whoever says that it was right after all is not taught it.
    const more = [teaches('i_9')], acts: Act[] = ['right', 'next'], two = play(() => more, { ask: () => says('hot air'), teach: () => 'known', tell: () => acts.shift()! }, { idea: () => ({ ...card, questions: hard, lessons: [] }), answer: (i) => result({ question: i.question, outcome: 'miss' }), overrule: () => { more.pop(); return result(); } });
    await two.session.run(); expect(two.seen.filter((s) => /^teach|^tell/.test(s))).toEqual(['teach One.|Two.', 'tell miss', 'tell right']);
  });
  test('“I was right” is believed, and a bad question is put away', async () => {
    let left = [asks('q_1')]; const acts: Act[] = ['right', 'next'], one = play(() => left, { ask: () => says('hot air'), tell: () => acts.shift()! }, { answer: () => result({ outcome: 'miss' }), overrule: () => { left = []; return result(); } });
    await one.session.run(); expect(one.seen.slice(0, 3)).toEqual(['ask q_1', 'tell miss', 'tell right']); expect(one.calls.find(([n]) => n === 'overrule')![1]).toEqual({ answer: 'a_1', outcome: 'right' });
    let more = [asks('q_1')]; const two = play(() => more, { ask: () => says('hot air'), tell: () => 'bad' }, { doubt: () => { more = []; return { did: { event: 1, say: 'It will not be asked again' } }; } }); await two.session.run(); expect(two.seen).toContain('It will not be asked again. Enter to go on.');
  });
});
