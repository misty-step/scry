/** Studying on a device whose connection comes and goes and whose app gets closed, against the real server. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Step } from '../src/shared/types.ts';
import { memoryShelf, Outbox, type Errand } from '../src/web/study/outbox.ts';
import type { Pack } from '../src/web/study/plan.ts';
import { Sitting, type Asked, type Phase } from '../src/web/study/sitting.ts';
import { world, type Person, type World } from './world.ts';

let w: World;
beforeAll(async () => { w = await world(); }, 60_000);
afterAll(() => w?.stop());

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function until<T>(see: () => T | undefined | false | null, ms = 6000): Promise<T> { for (const end = Date.now() + ms; ;) { const got = see(); if (got) return got; if (Date.now() > end) throw new Error('It never came: ' + see.toString()); await wait(10); } }

/** One device. What it keeps outlives the app; `line` is its connection. */
function device(who: Person) {
  const shelf = memoryShelf(), line = { up: true, /** The server heard, but its reply never arrived. */ deaf: 0 }, told: string[] = [], sent: { op: Errand; key?: unknown }[] = []; let kept: Pack | null = null, outbox!: Outbox;
  const offline = () => Object.assign(new Error('You are offline.'), { code: 'offline', status: 0, fix: '' });
  const send = async (op: Errand, input: Record<string, unknown>) => { if (!line.up) throw offline(); sent.push({ op, key: input.key }); const out = await who.call(op, input as never); if (line.deaf > 0) { line.deaf--; throw offline(); } return out; };
  return {
    line, told, sent, get outbox() { return outbox; },
    /** Open the app: nothing is remembered except what the device kept. */
    app(asked: Asked = {}): Sitting {
      outbox = new Outbox({ shelf, now: Date.now, who: () => who.email, send, patience: 60_000 });
      return new Sitting({ outbox, now: Date.now, changed() {}, tell: (say) => { told.push(say); },
        call: (async (name: never, input: never) => { if (!line.up) throw offline(); return who.call(name, input); }) as never,
        pack: { read: async () => structuredClone(kept), keep: (p) => { kept = structuredClone(p); }, did: (d) => { if (kept) kept.done = [...kept.done.filter((x) => x.key !== d.key), structuredClone(d)]; } } }, asked);
    },
    async back() { line.up = true; outbox.nudge(); await until(() => !outbox.waiting()); await wait(30); },
  };
}
const recall = (prompt: string, answer: string) => ({ rung: 3, prompt, answer, parts: [{ says: answer, core: true }], why: `${answer}, and nothing else.`, body: { kind: 'recall' as const, accept: [], long: false } });
const choose = (prompt: string, right: string, wrong: string) => ({ rung: 1, prompt, answer: right, parts: [], why: '', body: { kind: 'choose' as const, right: 0, options: [{ text: right, note: '' }, { text: wrong, note: 'That is the other one.' }] } });
const WORDS = ['Graupel', 'Cirrus', 'Sleet', 'Thunder', 'Nimbus', 'Hoarfrost'];
const topicOf = (title: string, words: string[], start = true) => ({ title, kind: 'subject', about: '', start, ideas: words.map((x) => ({ title: x, claim: `${x} is a thing in the sky.`, text: `${x}, explained.`, kind: 'concept', why: '', questions: [choose(`Which one is ${x}?`, x, 'Another'), recall(`What is ${x} called?`, x)] })) }) as never;
/** Someone with a few ideas, taught and ready to be asked about, or still to be taught. */
async function learner(words = WORDS, taught = true) {
  const you = await w.person(); await you.call('set_prefs', { minutes: 120 }); const made = await you.call('write_topic', topicOf('Weather', words));
  if (taught) for (const idea of made.ideas) await you.call('learned', { idea });
  return { you };
}
const phase = (it: Sitting, ...is: Phase[]) => until(() => is.includes(it.view.phase));
const right = (it: Sitting) => { const { question: q } = it.view; it.answer(q!.body.kind === 'choose' ? { how: 'chosen', pick: [0] } : { text: q!.answer }); };
const said = async (you: Person) => (await you.call('history', { limit: 100 })).answers;

describe('a sitting', () => {
  it('goes on without a connection, survives being closed, and is read in the order it was given', async () => {
    const { you } = await learner(), d = device(you), began = Date.now(), order: string[] = [];
    let it = d.app(); await it.open(); await phase(it, 'ask'); expect(it.view.step?.do).toBe('ask');
    d.line.up = false;
    // Judged here, on the spot, with nobody to ask.
    order.push(it.view.question!.prompt); right(it); expect(it.view.phase).toBe('told'); expect(it.view.told!.judged.outcome).toBe('right'); it.next(); expect(it.view.phase).toBe('ask');
    // Their own words need reading, and wait for that.
    while (it.view.question!.body.kind === 'choose') { order.push(it.view.question!.prompt); right(it); it.next(); }
    order.push(it.view.question!.prompt); it.answer({ text: 'the soft white kind that falls slowly' }); await phase(it, 'told'); expect(it.view.told!.judged.by).toBe('waiting');
    const next = (it.next(), it.view.question!.prompt); await until(() => d.outbox.waiting() === order.length);

    it = d.app(); await it.open(); expect(it.view.question!.prompt).toBe(next);                        // closed and opened again, still offline: on to the next, nothing twice
    order.push(next); right(it); expect(it.view.told!.judged.outcome).toBe('right'); const over = Date.now(); await wait(120);
    await d.back(); const rows = (await said(you)).toReversed();
    expect(rows.map((r) => r.prompt)).toEqual(order); expect(rows.every((r) => r.at >= began - 1 && r.at <= over + 1)).toBe(true);        // when it was said, not when it arrived
    expect(d.sent.filter((s) => s.op === 'answer')).toHaveLength(order.length);
  });

  it('begins with the question a link names, and then goes on as it would have', async () => {
    const { you } = await learner(), d = device(you), plain = d.app(); await plain.open(); await phase(plain, 'ask'); const now = plain.view.step!, wanted = (plain.view.ahead[1] as Extract<Step, { do: 'ask' }>).question.id;
    for (const up of [true, false]) { d.line.up = up; const it = d.app({ first: wanted }); await it.open(); await phase(it, 'ask'); expect(it.view.question!.id).toBe(wanted); expect(it.view.ahead[0]!.idea.id).toBe(now.idea.id); }
    d.line.up = true; const it = d.app({ first: wanted }); await it.open(); await phase(it, 'ask'); right(it); it.next(); expect(it.view.step!.idea.id).toBe(now.idea.id);
  });

  it('counts an answer once when the reply is lost on the way back', async () => {
    const { you } = await learner(['Graupel', 'Cirrus']), d = device(you), it = d.app(); await it.open(); await phase(it, 'ask');
    d.line.deaf = 1; right(it); await until(() => d.outbox.waiting() === 1); await d.back();
    expect(d.sent.filter((s) => s.op === 'answer')).toHaveLength(2); expect(await said(you)).toHaveLength(1);
  });

  it('goes on before the server has said anything, and brings a miss back behind two others', async () => {
    const { you } = await learner(), d = device(you), it = d.app(); await it.open(); await phase(it, 'ask'); d.line.up = false;
    const missed = it.view.step!.idea.id; it.answer({ how: 'gave_up' }); expect(it.view.told!.judged.outcome).toBe('miss');
    const seen: string[] = []; for (let n = 0; n < 3; n++) { it.next(); expect(it.view.phase).toBe('ask'); seen.push(it.view.step!.idea.id); right(it); }
    expect(seen.indexOf(missed)).toBe(2); expect(new Set(seen).size).toBe(3);
  });

  it('takes a hint as help, and says one that gives nothing away without a connection', async () => {
    const { you } = await learner(['Graupel', 'Cirrus']), d = device(you), it = d.app(); await it.open(); await phase(it, 'ask'); d.line.up = false; void it.hint(); expect(it.view.hint).toBe('');
    const hint = await until(() => it.view.hint); expect(hint.toLowerCase()).not.toContain(it.view.question!.answer.toLowerCase());
    right(it); expect(it.view.told!.judged.outcome).toBe('close'); await d.back(); await until(() => it.view.told?.result); expect(await said(you)).toMatchObject([{ outcome: 'close', helped: true }]);
  });

  it('counts a word that is nearly the word but another one', async () => {
    const { you } = await learner(['Graupel']), d = device(you), it = d.app(); w.models.decide = () => 'no';
    try {
      await it.open(); await phase(it, 'ask'); while (it.view.question!.body.kind !== 'recall') { right(it); it.next(); await phase(it, 'ask', 'end'); if (it.view.phase === 'end') throw new Error('no question to write an answer to'); }
      it.answer({ text: 'graple' }); await phase(it, 'told'); expect(it.view.told!.judged.outcome).toBe('miss'); expect((await said(you)).at(-1)).toMatchObject({ outcome: 'miss' });
    } finally { w.models.decide = () => undefined; }
  });

  it('believes them when they say they were right', async () => {
    const { you } = await learner(['Graupel', 'Cirrus']), d = device(you), it = d.app(); await it.open(); await phase(it, 'ask'); d.line.up = false;
    it.answer({ how: 'gave_up' }); it.overrule('right'); expect(it.view.told!.judged).toMatchObject({ outcome: 'right', by: 'you' }); expect(it.view.kept).toContain(it.view.step!.idea.id);
    const schedules = new Set<string>();
    const stop = it.subscribe(() => { if (it.view.told?.result) schedules.add(it.view.told.result.outcome); });
    await d.back(); await until(() => it.view.told?.result); stop();
    expect([...schedules]).toEqual(['right']);
    expect(await said(you)).toMatchObject([{ outcome: 'right', by: 'you' }]);
  });

  it('takes a bad question back and moves on', async () => {
    const { you } = await learner(['Graupel', 'Cirrus']), d = device(you), it = d.app(); await it.open(); await phase(it, 'ask'); const q = it.view.question!.id;
    it.answer({ how: 'gave_up' }); await until(() => it.view.told?.result); it.bad(); await phase(it, 'ask'); expect(it.view.question!.id).not.toBe(q);
    await until(() => d.told.length); expect(await said(you)).toHaveLength(0); await it.load(); expect(it.view.ahead.every((s: Step) => s.do !== 'ask' || s.question.id !== q)).toBe(true);
  });
});

describe('learning something new', () => {
  it('begins with the lesson when that has a guess of its own', async () => {
    const { you } = await learner(['Graupel', 'Cirrus'], false), ideas = (await you.call('library', {})).topics[0]!.ideas, step = (say: string, guess?: object) => ({ say, svg: '<svg/>', ...(guess ? { guess } : {}) });
    const draw = (n: number, steps: object[]) => w.db.prepare(`INSERT INTO lesson(id,owner,idea,purpose,kind,body,state,made_by,created_at) VALUES(?1,?2,?3,'teach','steps',?4,'ready','you',1)`).bind(`l_own${n}`, you.id, ideas[n]!.id, JSON.stringify({ kind: 'steps', steps })).run();
    await draw(0, [step('A flake falls.', { prompt: 'What does it meet?', options: ['Drops', 'Dust'], right: 0 }), step('Drops freeze on it.')]); await draw(1, [step('High up.'), step('Only ice.')]);
    const it = device(you).app(); await it.open(); expect(it.view).toMatchObject({ phase: 'lesson', question: null, step: { idea: { title: 'Graupel' } } });
    void it.taught(); await phase(it, 'ask'); right(it); await until(() => it.view.told?.result); it.next(); await phase(it, 'guess', 'lesson'); expect(it.view).toMatchObject({ phase: 'guess', step: { idea: { title: 'Cirrus' } } });
  });
  it('guesses, teaches, lets the picture stand, and asks', async () => {
    const { you } = await learner(['Graupel', 'Cirrus'], false), d = device(you), it = d.app(); await it.open(); expect(it.view).toMatchObject({ phase: 'guess', question: { body: { kind: 'choose' } } });
    it.teach(false); expect(it.view.phase).toBe('lesson'); void it.taught(); expect(it.view.phase).toBe('whole'); await phase(it, 'ask'); expect(it.view.step!.idea.title).toBe('Graupel');
    right(it); await until(() => it.view.told?.result); expect(await said(you)).toHaveLength(1);       // the guess was never an answer
  });
  it('asks whoever says they know it, and teaches only if they do not', async () => {
    const { you } = await learner(['Graupel', 'Cirrus'], false), d = device(you), it = d.app(); await it.open(); it.prove(); expect(it.view).toMatchObject({ phase: 'ask', already: true }); it.answer({ how: 'gave_up' }); expect(it.view).toMatchObject({ phase: 'lesson', missed: true });
    void it.taught(); await phase(it, 'ask'); right(it); expect(it.view.phase).toBe('told');
    it.next(); await phase(it, 'guess', 'lesson'); const knew = it.view.step!.idea.title; it.prove(); it.answer({ text: knew }); await until(() => it.view.told?.result); expect(it.view.told!.result!.due - Date.now()).toBeGreaterThan(3 * 86_400_000);
  });
  it('has all of it without a connection', async () => {
    const { you } = await learner(['Graupel'], false), d = device(you), first = d.app(); await first.open(); d.line.up = false; const it = d.app(); await it.open(); expect(it.view.phase).toBe('guess');
    it.teach(null); void it.taught(); await phase(it, 'ask'); right(it); expect(it.view.told!.judged.outcome).toBe('right'); it.next(); await phase(it, 'end'); expect(it.view.kept).toHaveLength(1);
    await d.back(); expect(d.sent.map((s) => s.op)).toEqual(['learned', 'answer']);
  });
});

describe('the end', () => {
  it('owes nothing after the minutes they gave, says what was kept, and goes on with what it offered only when asked', async () => {
    const { you } = await learner(WORDS, false), d = device(you), it = d.app(); await you.call('set_prefs', { minutes: 5 }); await it.open();
    for (let n = 0; n < 60 && it.view.phase !== 'end'; n++) {
      if (it.view.phase === 'guess') it.teach(null); else if (it.view.phase === 'lesson') { void it.taught(); await phase(it, 'ask'); } else if (it.view.phase === 'ask') { right(it); await until(() => it.view.told?.result); } else { it.next(); await phase(it, 'guess', 'lesson', 'ask', 'end'); }
    }
    expect(it.view).toMatchObject({ phase: 'end', step: null, today: { left: 0 } }); expect(it.view.kept.length).toBeGreaterThan(0); expect(it.view.kept.length).toBeLessThan(WORDS.length);
    const offer = it.view.today!.offer!; expect(offer.do).toBe('learn'); expect(it.view.kept).not.toContain(offer.idea!.id);
    await it.carryOn(offer); expect(it.view).toMatchObject({ phase: expect.stringMatching(/guess|lesson/), step: { do: 'learn', idea: { id: offer.idea!.id } } });
  });
  it('goes on elsewhere when what it offers is not in the topic they opened', async () => {
    const { you } = await learner(['Graupel'], false), d = device(you), one = (await you.call('library', {})).topics[0]!.id; await you.call('write_topic', topicOf('Light in the Sky', ['Halo', 'Glory']));
    const it = d.app({ topic: one }); await it.open(); expect(it.view.step!.topic.id).toBe(one); it.teach(null); void it.taught(); await phase(it, 'ask'); right(it); await until(() => it.view.told?.result); it.next(); await phase(it, 'end');
    const offer = it.view.today!.offer!; expect(offer).toMatchObject({ do: 'learn', topic: { title: 'Light in the Sky' } }); await it.carryOn(offer); expect(it.view).toMatchObject({ phase: expect.stringMatching(/guess|lesson/), step: { idea: { id: offer.idea!.id } } });
  });
  it('goes on with what is due today after one topic', async () => {
    const { you } = await learner(['Graupel', 'Cirrus']), d = device(you); await you.call('write_topic', topicOf('Light in the Sky', ['Halo'])); const two = (await you.call('library', {})).topics.find((t) => t.title === 'Light in the Sky')!; await you.call('learned', { idea: two.ideas[0]!.id });
    const it = d.app({ topic: two.id }); await it.open(); await phase(it, 'ask'); right(it); await until(() => it.view.told?.result); it.next(); await phase(it, 'end'); const offer = it.view.today!.offer!; expect(offer).toEqual({ do: 'rest', count: 2 });
    await it.carryOn(offer); expect(it.view).toMatchObject({ phase: 'ask', step: { topic: { title: 'Weather' } } }); right(it); await until(() => it.view.told?.result); it.next(); expect(it.view).toMatchObject({ phase: 'ask', step: { topic: { title: 'Weather' } } });
  });
  it('begins by itself when there is something new to learn', async () => {
    const { you } = await learner(['Graupel']), d = device(you), it = d.app(); await it.open(); await phase(it, 'ask'); right(it); await until(() => it.view.told?.result); it.next(); await phase(it, 'end');
    await you.call('write_topic', topicOf('Light in the Sky', ['Halo'])); await it.load(); expect(it.view).toMatchObject({ phase: expect.stringMatching(/guess|lesson/), step: { do: 'learn', idea: { title: 'Halo' } } });
  });
});
