/** A session without looking, against the real server. The person is a script; there is no sound and no screen. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Question } from '../src/shared/types.ts';
import { memoryShelf, Outbox, type Errand } from '../src/web/study/outbox.ts';
import type { Pack } from '../src/web/study/plan.ts';
import { Walk, type Hands, type WalkNeeds } from '../src/web/talk/walk';
import { world, type Person, type World } from './world.ts';

let w: World;
beforeAll(async () => { w = await world(); }, 60_000);
afterAll(() => w?.stop());

const recall = (prompt: string, answer: string) => ({ rung: 3, prompt, answer, parts: [{ says: answer, core: true }], why: '', body: { kind: 'recall' as const, accept: [], long: false } });
const choose = (prompt: string, right: string, wrong: string[]) => ({ rung: 1, prompt, answer: right, parts: [], why: '', body: { kind: 'choose' as const, right: 0, options: [{ text: right, note: '' }, ...wrong.map((text) => ({ text, note: `${text} is another one.` }))] } });
const SKY = ['Graupel', 'Cirrus', 'Sleet', 'Nimbus', 'Hoarfrost'], LESSON = 'It falls when the air is cold.\n\nIt melts in the hand.';
async function learner({ taught = true, words = SKY, choices = false } = {}) {
  const you = await w.person(); await you.call('set_prefs', { minutes: 120 });
  const made = await you.call('write_topic', { title: 'Weather', kind: 'subject', about: '', start: true, ideas: words.map((x) => ({ title: x, claim: `${x} is a thing in the sky.`, text: `${x} is a thing in the sky.\n\n${LESSON}`, kind: 'concept', why: '', questions: [choices ? choose(`Which one has ${x.length} letters, ${x[0]} first?`, x, words.filter((o) => o !== x).slice(0, 3)) : recall(`What do you call the ${x.length} letter one with ${x[0]} and ${x.at(-1)}?`, x)] })) } as never);
  if (taught) for (const idea of made.ideas) await you.call('learned', { idea }); return { you, ideas: made.ideas };
}

type Spoken = (line: string, walk: Walk) => string | null | undefined | void;
type Refusal = Error & { code: string; fix: string };
const USED_UP = 'This month’s allowance is used up.', usedUp = (message = USED_UP, fix = 'New material starts again when your plan renews.'): Refusal => Object.assign(new Error(message), { code: 'plan', fix });
/** `turn`: what they say when Scry listens. `over`: what they say over a line. Both may answer nothing. */
function walking(you: Person, turn: (q: Question, walk: Walk) => string | null, over: Spoken = () => null, more: Partial<WalkNeeds> = {}) {
  const heard: string[] = [], paces: number[] = [], sent: [Errand, Record<string, unknown>][] = [], asked: [string, object][] = [], feels: string[] = [], plan = { no: null as Refusal | null }; let kept: Pack | null = null, pauses = 0, turns = 0;
  const hands: Hands = {
    async tell(lines, takes) { for await (const l of lines) { if (typeof l !== 'string') continue; heard.push(l); const s = over(l, walk); if (s && takes(s, { knew: true, brief: false })) return s; } return null; },
    async hear() { if (++turns > 60) throw new Error('It goes on for ever: ' + heard.slice(-6).join(' | ')); return turn(walk.view.question!, walk); }, ready: async () => {}, refused: () => plan.no as never,
  };
  const outbox = new Outbox({ shelf: memoryShelf(), now: Date.now, who: () => you.email, send: async (op, input) => { sent.push([op, input]); return you.call(op, input as never); } });
  const walk: Walk = new Walk({ hands, now: Date.now, call: (name, input) => you.call(name, input), outbox, pack: { read: async () => kept, keep: (p) => { kept = p; }, did() {} }, changed() {}, pace: (by) => { paces.push(by); }, pause: async () => { pauses++; }, offline: () => false, online: async () => {}, feel: (o) => { feels.push(o); }, ask: async (said, about, speak) => { asked.push([said, about]); await speak((async function* () { yield 'Because it is cold.'; })()); }, ...more });
  return { walk, heard, paces, sent, asked, feels, plan, get pauses() { return pauses; }, async go() { await walk.open(); await walk.begin(); }, answers: () => sent.filter(([op]) => op === 'answer').map(([, i]) => i) };
}
/** The right answer, the way someone would say it. */
const right = (q: Question, walk: Walk) => (q.body.kind === 'choose' ? ['The first one.', 'Second.', 'Number three.', 'The last one.'][walk.view.order.indexOf(q.body.right)]! : `${q.answer}.`);
const history = async (you: Person) => (await you.call('history', { limit: 50 })).answers;

describe('a walk', () => {
  it('asks, listens, judges, says how it went and ends with what was kept', async () => {
    const { you } = await learner({ words: SKY.slice(0, 4) }); let n = 0;
    const it = walking(you, (q, walk) => { n++; return n === 1 ? right(q, walk) : n === 2 ? 'Give me a hint.' : n === 3 ? right(q, walk) : n === 4 ? 'I don’t know.' : 'That’s enough for today.'; }); await it.go();
    expect(it.walk.view).toMatchObject({ phase: 'over', ended: 'stopped' }); expect(it.walk.view.kept).toHaveLength(2);
    const said = it.heard.join(' | '); expect(said).toMatch(/^What do you call .*\? \| Right\. \| What do you call .*\? \| [^|]+ \| Right, with a hint\. \| What do you call .*\? \| \w+\. \| What do you call .*\? \| You kept two ideas today\.$/);
    expect(it.feels).toEqual(['right', 'close']);
    await w.settled(); const rows = (await history(you)).reverse(); expect(rows.map((r) => r.outcome)).toEqual(['right', 'close', 'miss']); expect(it.answers().map((a) => (a.reply as { how: string }).how)).toEqual(['spoken', 'spoken', 'gave_up']); expect(it.answers().map((a) => a.help)).toEqual([0, 1, 0]);
  });

  it('reads choices aloud and understands which one they mean', async () => {
    const { you } = await learner({ choices: true, words: SKY.slice(0, 4) }), picked: [number, number][] = [];
    const it = walking(you, (q, walk) => { if (it.answers().length >= 3) return 'Stop.'; if (q.body.kind === 'choose') picked.push([walk.view.order.indexOf(q.body.right), it.answers().length]); return right(q, walk); }); await it.go();
    const rows = it.answers().filter((a) => (a.reply as { pick?: number[] }).pick); expect(rows.length).toBeGreaterThan(0); for (const a of rows) expect((a.reply as { pick: number[] }).pick).toEqual([0]);
    expect(it.heard.filter((l) => l.startsWith('First: ')).length).toBe(picked.length); expect((await history(you)).every((r) => r.outcome === 'right')).toBe(true);
  });

  it('asks once more when it is not clear which one, and then leaves it', async () => {
    const { you } = await learner({ choices: true, words: SKY.slice(0, 4) }), it = walking(you, (q) => (q.body.kind === 'choose' ? 'The purple one.' : 'Stop.')); await it.go();
    const again = it.heard.filter((l) => l === 'First, second, third or fourth?'); expect(again.length).toBeGreaterThan(0); expect(again.length % 2).toBe(0); expect(it.answers()).toHaveLength(0);
  });

  it('reads a lesson aloud and then asks about it, never the other way round', async () => {
    const { you } = await learner({ taught: false, words: ['Graupel'] }), it = walking(you, right); await it.go();
    expect(it.heard.slice(0, 6)).toEqual(['Something new: Graupel.', 'Graupel is a thing in the sky.', 'It falls when the air is cold.', 'It melts in the hand.', 'What do you call the 7 letter one with G and l?', 'Right.']);
    expect(it.sent.map(([op]) => op)).toEqual(['learned', 'answer']); expect(it.walk.view).toMatchObject({ phase: 'over', ended: 'done' }); expect(it.heard.at(-1)).toBe('You kept one idea today.');
  });
  it('asks at once when they say they know it, and teaches it when they do not', async () => {
    const { you } = await learner({ taught: false, words: ['Graupel'] }); let n = 0; const it = walking(you, (q, walk) => (n++ ? right(q, walk) : 'Snow'), (l) => (l === 'Graupel is a thing in the sky.' && !n ? 'I know this.' : null)); await it.go();
    expect(it.answers()[0]).toMatchObject({ already: true }); expect(it.heard.filter((l) => l.startsWith('Something new'))).toHaveLength(1); expect(it.heard.filter((l) => l === 'It melts in the hand.')).toHaveLength(1); expect(it.heard.at(-1)).toBe('You kept one idea today.');
  });
  it('answers a question about the lesson, and goes on with the lesson', async () => {
    const { you, ideas } = await learner({ taught: false, words: ['Graupel'] }), it = walking(you, right, (l) => (l === 'It falls when the air is cold.' ? 'Why is that?' : null)); await it.go();
    expect(it.asked).toEqual([['Why is that?', { topic: expect.any(String), idea: ideas[0] }]]); const at = it.heard.indexOf('Because it is cold.'); expect(it.heard[at - 1]).toBe('It falls when the air is cold.'); expect(it.heard[at + 1]).toBe('It melts in the hand.');
  });
  it('says that it is thinking when a reply takes a while', async () => {
    const { you } = await learner({ taught: false, words: ['Graupel'] }), it = walking(you, right, (l) => (l === 'It falls when the air is cold.' ? 'Why is that?' : null), { ask: async (_said, _about, speak) => { await new Promise((r) => setTimeout(r, 1700)); await speak((async function* () { yield 'Because it is cold.'; })()); } }); await it.go();
    const at = it.heard.indexOf('Let me see.'); expect(at).toBeGreaterThan(0); expect(it.heard[at + 1]).toBe('Because it is cold.'); expect(it.heard[at + 2]).toBe('It melts in the hand.');
  });

  it('honours “I was right”, whenever it is said', async () => {
    const { you } = await learner({ words: ['Graupel', 'Cirrus'] }); let n = 0; const it = walking(you, () => (n++ ? 'Stop.' : 'The purple one with the hat'), (l, walk) => (walk.view.phase === 'told' && l === 'Not yet.' ? 'I was right.' : null)); await it.go();
    expect(it.heard).toContain('Counted as right.'); expect(it.heard.at(-1)).toBe('You kept one idea today.'); await new Promise((r) => setTimeout(r, 200)); expect((await history(you))[0]).toMatchObject({ outcome: 'right', by: 'you' });
  });

  it('repeats, slows down, pauses and skips without a word to the server', async () => {
    const { you } = await learner({ words: ['Graupel', 'Cirrus'] }), say = ['Say that again.', 'Slower, please.', 'Pause.', 'Skip.', 'Stop.'], it = walking(you, () => say.shift()!); await it.go();
    const first = it.heard[0]!; expect(it.heard.slice(0, 4)).toEqual([first, first, first, first]); expect(it.heard[4]).not.toBe(first); expect(it.paces).toEqual([-1]); expect(it.pauses).toBe(1); expect(it.answers()).toHaveLength(0);
  });
  it('does not take a request in their own words for an answer', async () => {
    const { you } = await learner({ words: ['Graupel', 'Cirrus'] }), means: Record<string, string> = { 'Could you read me the question one more time?': 'repeat', 'One sec, I have to cross the road.': 'wait', 'What do you mean by letter?': 'ask', 'Two coffees, please.': 'other', 'Can I have a clue, please?': 'hint', 'Let’s come back to that one tomorrow.': 'skip', 'I’m home now, so let’s finish up.': 'stop' };
    w.models.decide = (id, _q, state) => (id === 'means' ? means[String(state.they_said)] : undefined); const say = Object.keys(means), it = walking(you, () => say.shift()!); await it.go(); w.models.decide = () => undefined;
    const first = it.heard[0]!, at = it.heard.findIndex((l) => l.startsWith('What do you call') && l !== first); expect(it.heard.slice(0, 5)).toEqual([first, first, 'Because it is cold.', first, first]); expect(at).toBe(6);
    // What they asked is about a question that is still open, so its answer must not be given.
    expect(it.asked).toEqual([['What do you mean by letter?', expect.objectContaining({ question: expect.stringMatching(/^q_/) })]]); expect(it.asked[0]![1]).not.toHaveProperty('answer');
    expect(it.answers()).toHaveLength(0); expect(it.walk.view.ended).toBe('stopped'); expect(say).toEqual([]);
  });
  it('knows a usual request and a plain answer without asking anyone', async () => {
    const { you } = await learner({ words: ['Graupel', 'Cirrus'] }), from = w.models.calls.length; let n = 0; const it = walking(you, (q, walk) => (n++ ? n === 2 ? right(q, walk) : 'Stop.' : 'Say that again.')); await it.go();
    expect(w.models.calls.slice(from).filter((c) => 'means' in ((c.body.questions as object | undefined) ?? {}))).toEqual([]); expect(it.heard[2]).toBe('Right.');
  });
  it('without anyone to ask, judges what may be an answer and answers what is plainly a question', async () => {
    const { you } = await learner({ words: ['Graupel'] }), say = ['What do you mean by letter?', 'Snow, I think.', 'Stop.']; const it = walking(you, () => say.shift()!, undefined, { call: (async (name: string, input: never) => { if (name === 'meant') throw new Error('away'); return you.call(name as never, input); }) as WalkNeeds['call'] }); await it.go();
    expect(it.asked).toHaveLength(1); expect(it.answers().map((a) => (a.reply as { text: string }).text)[0]).toBe('Snow, I think.');
  });
  it('does not take voices around them for somebody who is there', async () => {
    const { you } = await learner({ words: ['Graupel'] }), it = walking(you, () => 'The next station is Clark and Lake.'); w.models.decide = (id) => (id === 'means' ? 'other' : undefined); await it.go(); w.models.decide = () => undefined; expect(it.walk.view.ended).toBe('silent'); expect(it.answers()).toHaveLength(0);
  });
  it('takes the choice they mean, not the one they rule out', async () => {
    const { you } = await learner({ choices: true, words: SKY.slice(0, 4) }); let place = 0;
    w.models.decide = (id) => (id === 'option' ? ['first', 'second', 'third', 'fourth'][place] : undefined);
    const it = walking(you, (q, walk) => { if (it.answers().length || q.body.kind !== 'choose') return 'Stop.'; place = walk.view.order.indexOf(q.body.right); return 'It’s not the last one, and the others are too warm.'; }); await it.go(); w.models.decide = () => undefined;
    expect(it.answers()[0]!.reply).toMatchObject({ pick: [0] });
  });
  it('takes an answer said over the question, and does not mistake a remark for one', async () => {
    const { you } = await learner({ words: ['Graupel', 'Cirrus'] }); let n = 0; const it = walking(you, () => 'Stop.', (l, walk) => (walk.view.phase === 'asking' && l.startsWith('What do you call') && !n++ ? walk.view.question!.answer : null)); await it.go(); expect(it.answers()).toHaveLength(1); expect(it.heard[1]).toBe('Right.');
    const other = await learner({ taught: false, words: ['Graupel'] }), walk = walking(other.you, right, (l) => (l === 'It falls when the air is cold.' ? 'What a lovely tree.' : null)); await walk.go(); expect(walk.asked).toEqual([]); expect(walk.heard).toContain('It melts in the hand.');
  });

  it('does not run on in a pocket: after two silences it asks once, then ends', async () => {
    const { you } = await learner(), it = walking(you, () => ''); await it.go(); const first = it.heard[0]!;
    expect(it.heard).toEqual([first, first, 'Are you still there?', 'I’ll stop here.']); expect(it.walk.view).toMatchObject({ phase: 'over', ended: 'silent' }); expect(it.answers()).toHaveLength(0);
  });
  it('goes on when they are still there after all', async () => { const { you } = await learner({ words: ['Graupel', 'Cirrus'] }); let n = 0; const it = walking(you, (q, walk) => { n++; return n < 3 ? '' : n === 3 ? 'Yes, I’m here.' : n === 4 ? right(q, walk) : 'Stop.'; }); await it.go(); expect(it.heard.slice(2, 5)).toEqual(['Are you still there?', it.heard[0], 'Right.']); });

  it('waits out a lost connection and takes up where it was', async () => {
    const { you } = await learner({ words: ['Graupel', 'Cirrus'] }); let off = false, waits = 0, n = 0;
    const it = walking(you, (q, walk) => { n++; if (n === 1) { off = true; throw Object.assign(new Error('You are offline.'), { code: 'offline' }); } return n === 2 ? right(q, walk) : 'Stop.'; }, undefined, { offline: () => off, online: async () => { waits++; off = false; } }); await it.go();
    expect(it.heard.slice(0, 4)).toEqual([it.heard[0], 'You are offline.', 'I’ll go on when you are back.', it.heard[0]]); expect(waits).toBe(1); expect(it.heard.at(-1)).toBe('You kept one idea today.');
  });
  it('asks to hear it again when something went wrong with it once', async () => { const { you } = await learner({ words: ['Graupel', 'Cirrus'] }); let n = 0; const it = walking(you, (q, walk) => { if (!n++) throw Object.assign(new Error('broken'), { code: 'broken' }); return n === 2 ? right(q, walk) : 'Stop.'; }); await it.go(); expect(it.heard.slice(1, 3)).toEqual(['I didn’t catch that.', 'Right.']); });
  it('ends when the plan does not pay for listening any more, and says what still works', async () => {
    const { you } = await learner({ words: SKY.slice(0, 3) }); let n = 0; const it = walking(you, (q, walk) => { if (n++) throw usedUp(); return right(q, walk); }); await it.go();
    expect(it.heard.slice(1)).toEqual(['Right.', expect.stringMatching(/^What do you call/), USED_UP, 'You can still study on the screen.', 'You kept one idea today.']); expect(it.pauses).toBe(0);
    expect(it.walk.view).toMatchObject({ phase: 'over', ended: 'spent', problem: { message: USED_UP, fix: 'You can still study on the screen.' } }); expect(it.walk.view.kept).toHaveLength(1);
  });
  it('asks nothing more once its voice has been refused', async () => {
    const { you } = await learner({ words: SKY.slice(0, 3) }), it = walking(you, (q, walk) => { it.plan.no = usedUp(); return right(q, walk); }); await it.go();
    expect(it.heard.slice(1)).toEqual(['Right.', USED_UP, 'You can still study on the screen.', 'You kept one idea today.']);
  });
  it('knows before it begins, and does not promise what will be refused', async () => {
    const { you } = await learner({ words: ['Graupel'] }), it = walking(you, right); it.plan.no = usedUp(); await it.walk.open(); expect(it.walk.view).toMatchObject({ phase: 'over', ended: 'spent', problem: { message: USED_UP, fix: 'You can still study on the screen.' } }); expect(it.heard).toEqual([]);
    // When not even studying is left, the server's own words say what to do.
    const over = walking(you, right, undefined, { call: async () => { throw usedUp('Your plan has ended.', 'Open Settings, then Plan.'); } }); await over.walk.open(); expect(over.walk.view).toMatchObject({ phase: 'over', ended: 'spent', problem: { message: 'Your plan has ended.', fix: 'Open Settings, then Plan.' } });
  });
  it('says so when there is nothing to ask by ear', async () => { const you = await w.person(), it = walking(you, () => 'Stop.'); await it.go(); expect(it.walk.view).toMatchObject({ phase: 'over', ended: 'done', ready: 0 }); expect(it.heard).toEqual(['Nothing to ask by ear right now.']); });
});
