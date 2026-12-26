/** What people say to Scry, understood on the device, and what Scry says back when nobody is looking at the screen. */
import { describe, expect, it } from 'vitest';
import type { Judgement, Question, Reply, Step } from '../src/shared/types';
import { answer, missing, orderOf, question, readingQuestion, reply, verdict, which, worksByEar } from '../src/web/talk/by-ear';
import { base64, ogg, wav } from '../src/web/talk/clip';
import { asks, chosen, command, nothingElse, wonders } from '../src/web/talk/commands';
import { LOST, openers } from '../src/web/talk/openers';
import { arriving, sentences } from '../src/web/talk/sentences';

describe('commands', () => {
  it.each(Object.entries({
    repeat: ['Repeat.', 'Can you repeat that, please?', 'What?', 'Sorry?', 'Say that again.', 'Please repeat, repeat.', 'Again.'], slower: ['Slower, please.', 'Slow down.', 'Slow now.', 'That’s too fast.'], faster: ['Faster.', 'Speed up'],
    hint: ['Hint.', 'Can I get a hint?', 'Could you give me a hint please', 'Help.'], unknown: ['I don’t know.', 'I have no idea', 'Pass.', 'No clue.'], skip: ['Skip.', 'Skip this one.', 'Next question, please.', 'Not now.'],
    stop: ['Stop.', 'Stop!', 'Okay, stop.', 'Stop, stop.', 'That’s enough for today.', 'Hey Scry, stop.', 'Goodbye.'], pause: ['Pause.', 'Pause for a minute, please.', 'Let’s take a break.'], wait: ['Hold on.', 'Um, let me think.', 'Give me a second.'],
    right: ['I was right.', 'No, I was right.', 'That’s what I said!', 'Count it.'], wrong: ['I guessed.', 'I was wrong.'], known: ['I know this.', 'I already know that'], on: ['Go on.', 'Okay, continue.'], here: ['Yes.', 'I’m here.', 'Yes, I’m here.', 'Yeah, still here.'],
    // Hesitation, a cough, a scrap of Scry's own voice: nobody's answer.
    um: ['Hmm.', 'Um, the', 'So.', 'Right.', 'Ew.', 'Mm.', 'Oh.', 'Hi.', 'Huh.', 'Thank you.'],
  }).flatMap(([want, all]) => all.map((s) => [s, want] as const)))('“%s” is %s', (said, want) => { expect(command(said)).toBe(want); });
  it.each(['Stop the car.', 'I don’t know, maybe the tilt?', 'The hint is in the name.', 'It skips a beat.', 'What causes it is heat.', 'Again and again.', 'Faster than sound.', 'Close.', 'Paws.', 'Next to the river', 'Yes, it is.', ''])('“%s” is something else', (said) => { expect(command(said)).toBeNull(); });
  it('knows a question from an answer', () => {
    for (const s of ['Why?', 'Why is that?', 'Why does it bang?', 'What do you mean?', 'How far is that?', 'I don’t get it', 'Explain that.', 'Okay, but why?']) expect(asks(s), s).toBe(true);
    for (const s of ['Got it.', 'Okay.', 'Turn left here.', 'What a lovely tree.', 'The tilt of the axis']) expect(asks(s), s).toBe(false);
  });
  it('while a question is open, takes only what cannot be an answer for a question', () => {
    for (const s of ['What do you mean by tilt?', 'Why does that matter?', 'I don’t understand the question.', 'Okay, what does the word axis mean?']) expect(wonders(s), s).toBe(true);
    for (const s of ['Is it because we are closer to the sun?', 'The tilt of the axis?', 'So the tilt?', 'For example a lens']) expect(wonders(s), s).toBe(false);
  });
});

describe('a choice, made aloud', () => {
  const storms = ['Ice crystals and soft hail', 'Two clouds of different heat', 'Raindrops and dust'];
  it.each([[0, ['First.', 'The first one.', 'One.', 'Number one', 'Option A', 'Ice crystals', 'hail', 'the ice one']], [1, ['Second.', 'Two.', 'To.', 'Too.', 'B.', 'Bee.', 'The middle one.', 'clouds', 'I think it is the second one, two clouds']], [2, ['Three', 'Third, I think.', 'The last one.', 'C', 'See.', 'The one with dust', 'Rain drops and dust']], [null, ['None of them', 'The fourth', 'Banana', 'First or second']]] as const)('%s', (want, all) => { for (const said of all) expect(chosen(storms, said), said).toBe(want); });
  it('never takes the one they rule out', () => {
    const two = ['The tilt of the axis', 'The distance from the Sun'];
    for (const s of ['Not the first one.', 'Not the distance one.', 'Definitely not the second.', 'It isn’t the tilt.', 'Not the last one.', 'Anything but the tilt.']) expect(chosen(two, s), s).toBeNull();
    expect(chosen(['It does not change', 'It doubles'], 'It does not change.')).toBe(0); expect(chosen(two, 'I’m not sure, the second one.')).toBe(1);
  });
  it('knows whether anything they said is left over', () => {
    for (const s of ['Two.', 'The second one.', 'I think it is the second one, two clouds.', 'Clouds, please.']) expect(nothingElse(storms[1]!, s), s).toBe(true); expect(nothingElse(storms[2]!, 'Rain drops and dust')).toBe(true);
    for (const s of ['The clouds are the wrong one.', 'The second is out, so the first.']) expect(nothingElse(storms[1]!, s), s).toBe(false);
  });
  it('goes by the word before the place when the choices are numbers', () => { expect(chosen(['Three', 'One', 'Two'], 'Two.')).toBe(2); expect(chosen(['Three', 'One', 'Two'], 'The second one.')).toBe(1); });
  it('hears long words the way a machine writes them down', () => { const all = ['Diamagnetic', 'Paramagnetic', 'Ferromagnetic']; expect(chosen(all, 'para magnetic')).toBe(1); expect(chosen(all, 'ferro magnetic')).toBe(2); expect(chosen(['True', 'False'], 'I think that’s false.')).toBe(1); });
});

const made = { idea: 'i_1', rung: 2 as const, parts: [], why: '', madeBy: 'test', createdAt: 0 }, topic = { id: 't_1', title: 'Ozymandias', ink: 'ink' } as unknown as Step['topic'], step = { key: 'k1', topic };
const choose: Question = { ...made, id: 'q_1', prompt: 'What bumps together in a storm cloud?', answer: 'Ice crystals and soft hail', body: { kind: 'choose', right: 0, options: [{ text: 'Ice crystals and soft hail', note: '' }, { text: 'Two clouds', note: 'Clouds make no sound when they meet.' }, { text: 'Raindrops', note: '' }] } as Question['body'] };
const recall: Question = { ...made, id: 'q_2', prompt: 'Why does thunder roll', answer: 'sound from different parts of the bolt arrives at different times', parts: [{ says: 'the bolt is long', core: true }, { says: 'its far end is heard later', core: true }], body: { kind: 'recall', accept: [], long: true } as Question['body'] };
const judged = (outcome: Judgement['outcome'], got: ('yes' | 'no' | 'wrong')[] = [], more: Partial<Judgement> = {}): Judgement => ({ outcome, parts: got.map((g, i) => ({ says: recall.parts[i]!.says, core: true, got: g })) as Judgement['parts'], note: '', by: 'model', sure: true, ms: 0, ...more });
const spoken = (text: string): Reply => ({ text, how: 'spoken' });

describe('what is said', () => {
  it('reads choices by their place, in the order they will be understood in', () => {
    const lines = question(choose, step) as string[], order = orderOf(choose, step.key); expect(lines[0]).toBe('What bumps together in a storm cloud?'); expect(lines.slice(1).map((l) => l.split(': ')[0])).toEqual(['First', 'Second', 'Third']);
    lines.slice(1).forEach((l, i) => { expect(l).toContain((choose.body as { options: { text: string }[] }).options[order[i]!]!.text); expect(reply(choose, step.key, ['the first', 'the second', 'the third'][i]!)).toMatchObject({ how: 'spoken', pick: [order[i]] }); });
    expect(reply(choose, step.key, 'the moon')).toBeNull(); expect(reply(choose, step.key, 'the frozen stuff', order.indexOf(0))).toMatchObject({ pick: [0] }); expect(reply(choose, step.key, 'the first', null)).toBeNull(); expect(which(choose)).toBe('First, second or third?');
  });
  it('matches plain speech to formatted prompts and only the choice being read, after any audio', () => {
    const texts = ['*rain*', '**rain** clouds', '{雨|あめ}'], plain = ['rain', 'rain clouds', '雨'];
    const q: Question = { ...choose, prompt: 'What does *rain* mean?', media: { kind: 'audio', src: 'say:Listen.', alt: '' }, body: { kind: 'choose', right: 2, options: texts.map((text) => ({ text, note: '' })) } };
    const reading = (s: string | null) => readingQuestion(q, step, s);
    for (const s of [null, 'What does rain mean?', 'Listen.']) expect(reading(s)).toEqual({ active: [], extra: '' });
    const lines = question(q, step);
    orderOf(q, step.key).forEach((index, i) => {
      const said = `${['First', 'Second', 'Third'][i]}: ${plain[index]}.`;
      expect(reading(said)).toEqual({ active: [i], extra: '' });
      expect(reading(String(lines[i + 2]))).toEqual(reading(said));
    });
    expect(reading('Which one?')).toEqual({ active: [], extra: 'Which one?' });
  });
  it('highlights both choices when they are read in one sentence', () => {
    const q: Question = { ...choose, body: { kind: 'choose', right: 0, options: [{ text: '*Rain*', note: '' }, { text: '`Snow`', note: '' }] } };
    const said = orderOf(q, step.key)[0] === 0 ? 'Rain, or Snow?' : 'Snow, or Rain?';
    expect(readingQuestion(q, step, said)).toEqual({ active: [0, 1], extra: '' });
  });
  it('asks between two short ones the way people do', () => { const two: Question = { ...choose, body: { kind: 'choose', right: 1, options: [{ text: 'the bang', note: '' }, { text: 'the flash', note: '' }] } as Question['body'] }; expect(question(two, step)[1]).toMatch(/^The (bang, or the flash|flash, or the bang)\?$/); });
  it('gives the line before the one it asks for, or the name of the text', () => {
    const line = (before: string): Question => ({ ...made, id: 'q_3', prompt: 'What comes next?', answer: 'Stand in the desert.', body: { kind: 'recite', before, line: 'Stand in the desert.' } as Question['body'] });
    expect(question(line('One\nTwo\nThree'), step)).toEqual(['Two\nThree.', 'What comes next?']); expect(question({ ...line(''), prompt: 'How does it begin?' }, step)).toEqual(['Ozymandias. How does it begin?']);
  });
  it('says how it went in a word, and what was missing in one sentence', () => {
    expect(verdict(judged('right'), spoken('x'), 0)).toBe('Right.'); expect(verdict(judged('close', ['yes', 'yes']), spoken('x'), 1)).toBe('Right, with a hint.'); expect(verdict(judged('close', ['yes', 'no']), spoken('x'), 0)).toBe('Close.'); expect(verdict(judged('miss'), spoken('x'), 0)).toBe('Not yet.'); expect(verdict(judged('miss'), { text: '', how: 'gave_up' }, 0)).toBeNull();
    expect(missing(recall, judged('right'), spoken('x'), 'k1')).toEqual([]); expect(missing(recall, judged('close', ['yes', 'no']), spoken('x'), 'k1')).toEqual(['What was missing: its far end is heard later.']);
    expect(missing(recall, judged('close', ['yes', 'no']), spoken('x'), 'k1', 'You left out the far end')).toEqual(['You left out the far end.']); expect(missing(recall, judged('miss', ['no', 'no']), { text: '', how: 'gave_up' }, 'k1')).toEqual(['Sound from different parts of the bolt arrives at different times.']);
    expect(missing(choose, judged('miss', [], { by: 'exact', note: 'Clouds make no sound when they meet.' }), spoken('two clouds'), 'k1')).toEqual(['Clouds make no sound when they meet.', answer(choose, 'k1')]); expect(answer(choose, 'k1')).toMatch(/^(First|Second|Third): Ice crystals and soft hail\.$/);
  });
  it('leaves for the screen what needs eyes', () => {
    const of = (q: Question) => worksByEar({ do: 'ask', question: q } as Step); expect(of(recall)).toBe(true); expect(of(choose)).toBe(true); expect(of({ ...recall, media: { kind: 'audio', src: 'say:hola', alt: '' } })).toBe(true); expect(of({ ...recall, media: { kind: 'picture', src: 'x', alt: '' } })).toBe(false);
    for (const kind of ['place', 'order', 'draw', 'number']) expect(of({ ...recall, body: { kind } as unknown as Question['body'] }), kind).toBe(false);
    const learn = (more: object) => worksByEar({ do: 'learn', lesson: null, text: 'Words.', prove: recall, guess: null, ...more } as unknown as Step); expect(learn({})).toBe(true); expect(learn({ prove: null })).toBe(false); expect(learn({ text: '', lesson: { body: { kind: 'play', html: '' } } })).toBe(false); expect(learn({ text: '', lesson: { body: { kind: 'steps', steps: [{ say: 'Look.' }] } } })).toBe(true);
  });
});

describe('sentences', () => {
  it.each([
    ['Dr. Smith went to St. Louis at 3 p.m. on Friday. He met J. R. R. Tolkien there, and they talked until late.', 2], ['It is over. The air has no time to move, so it bursts outward faster than sound.', 1], ['Alfa', 1], ['...', 0], ['', 0], ['word and another word, '.repeat(40), 3],
  ])('%#', (text, n) => { const all = sentences(text); expect(all).toHaveLength(n); for (const s of all) { expect(text).toContain(s); expect(s.length).toBeLessThanOrEqual(341); } expect(all.join(' ').replace(/\s+/g, '')).toBe(text.trim().replace(/\s+/g, '').replace(/^\.+$/, '')); });
  it('come out one by one while the text is still arriving, and never half of one', async () => {
    const text = arriving(), out: string[] = [], reading = (async () => { for await (const s of text) out.push(s); })(), rest = () => new Promise((r) => setTimeout(r, 1));
    text.add('Lightning heats the air to thirty thou'); await rest(); expect(out).toEqual([]); text.add('sand degrees. The air around it has no time to move, so it bursts out'); await rest(); expect(out).toEqual(['Lightning heats the air to thirty thousand degrees.']);
    text.add('ward, and that is thunder.'); await rest(); expect(out).toHaveLength(1); text.end(); await reading; expect(out[1]).toBe('The air around it has no time to move, so it bursts outward, and that is thunder.');
  });
});

describe('first questions', () => {
  it('come from what just happened', () => {
    expect(openers({ question: recall, kind: 'concept', said: 'the echo', outcome: 'miss' })).toEqual(['Why isn’t it “the echo”?', 'Another example', LOST]);
    expect(openers({ question: recall, kind: 'concept', said: 'the bolt is long', outcome: 'close' })[0]).toBe('What did I leave out?');
    expect(openers({ question: recall, kind: 'concept', said: '', outcome: 'miss', like: 'Echo' })[0]).toBe('How is it different from “Echo”?');
    expect(openers({ question: recall, kind: 'word', said: 'x', outcome: 'right' })).toEqual(['Where does the word come from?', LOST]);
    expect(openers({ question: recall, kind: 'fact', said: 'a long answer about everything that anyone could ever think of saying here', outcome: 'miss' })[0]).toBe('Where did I go wrong?');
  });
});

describe('sound files', () => {
  it('are a WAV any program can read', () => { const file = wav(Float32Array.from([0, 0.5, -1, 2])), v = new DataView(file.buffer), text = (a: number) => String.fromCharCode(...file.slice(a, a + 4)); expect([text(0), text(8), text(36)]).toEqual(['RIFF', 'WAVE', 'data']); expect(v.getUint32(24, true)).toBe(16_000); expect(v.getUint32(40, true)).toBe(8); expect([v.getInt16(46, true), v.getInt16(48, true), v.getInt16(50, true)]).toEqual([16383, -32767, 32767]); });
  it('are an Ogg whose pages add up', () => {
    // 20 ms each, as their first byte says: whatever a browser claims about them, this is how long they are.
    const packets = Array.from({ length: 95 }, (_, i) => { const p = new Uint8Array(i === 3 ? 600 : 60).fill(i); p[0] = 9 << 3; return p; }), file = ogg(packets), pages: { kind: number; at: bigint; n: number; bytes: number }[] = [];
    // The checksum of a page is worked out over the page with the checksum itself left empty.
    const crc = (b: Uint8Array) => { let c = 0; for (const x of b) { c ^= x << 24; for (let i = 0; i < 8; i++) c = c & 0x80000000 ? (c << 1) ^ 0x04c11db7 : c << 1; } return c >>> 0; };
    for (let i = 0; i < file.length;) { expect(String.fromCharCode(...file.slice(i, i + 4))).toBe('OggS'); const v = new DataView(file.buffer, i), n = file[i + 26]!, bytes = file.slice(i + 27, i + 27 + n).reduce((a, b) => a + b, 0), whole = file.slice(i, i + 27 + n + bytes), sum = v.getUint32(22, true); whole.fill(0, 22, 26); expect(crc(whole)).toBe(sum); pages.push({ kind: file[i + 5]!, at: v.getBigUint64(6, true), n: v.getUint32(18, true), bytes }); i += 27 + n + bytes; }
    expect(pages.map((p) => p.n)).toEqual([0, 1, 2, 3, 4]); expect(pages[0]!.kind).toBe(2); expect(pages.at(-1)!.kind).toBe(4); expect(pages.at(-1)!.at).toBe(BigInt(95 * 20 * 48)); expect(pages.slice(2).reduce((a, p) => a + p.bytes, 0)).toBe(94 * 60 + 600);
  });
  it('know how long every kind of packet lasts', () => { const long = (...p: number[]) => { const f = ogg([Uint8Array.from(p)]), v = new DataView(f.buffer); return Number(v.getBigUint64(f.length - p.length - 28 + 6, true)) / 48; }; expect([long(0, 1), long(1 << 3, 1), long(3 << 3, 1), long(12 << 3, 1), long(16 << 3, 1), long(31 << 3, 1), long((31 << 3) | 1, 1), long((31 << 3) | 3, 6)]).toEqual([10, 20, 60, 10, 2.5, 20, 40, 120]); });
  it('are sent as text', () => { const bytes = Uint8Array.from({ length: 20_000 }, (_, i) => i % 256); expect(Buffer.from(base64(bytes), 'base64').equals(Buffer.from(bytes))).toBe(true); });
});
