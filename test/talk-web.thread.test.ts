/** A conversation with Scry, as the box and the ask sheet keep it: what arrives, in what order, and what happens when the line goes. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Said } from '../src/shared/types';

vi.stubGlobal('document', { querySelector: () => null }); vi.stubGlobal('location', { origin: 'http://localhost' }); vi.stubGlobal('localStorage', { getItem: () => null });
const fresh = vi.fn(async () => {}), read: string[] = [], hush = vi.fn(), told = vi.fn(); let mute = false;
vi.mock('../src/web/lib/data', () => ({ client: { invalidateQueries: () => fresh(), getQueryData: () => ({ email: 'someone@example.test' }) }, tellProblem: (e: unknown) => told(e) }));
vi.mock('../src/web/talk/speaker', () => ({ hush: () => hush(), noVoice: () => 'no voice', say: async (text: string | AsyncIterable<string>) => { if (typeof text === 'string') read.push(text); else for await (const s of text) read.push(s); return mute ? 'silent' : 'heard'; } }));
const { Thread, threadFor } = await import('../src/web/talk/thread');
const { Problem } = await import('../src/web/lib/api');

const did = (say: string) => ({ event: 7, say, undo: true }) as unknown as Extract<Said, { did: unknown }>['did'];
/** The server says these, one after another. A number is a wait in milliseconds, 'cut' is a line that goes dead. */
let script: (Said | number | 'cut')[] = [], asked: Record<string, unknown>[] = [];
vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
  asked.push(JSON.parse(init.body as string)); const line = new TextEncoder(), now = script;
  if (now[0] === 'cut') throw new TypeError('no network');
  return new Response(new ReadableStream({ async start(c) { init.signal?.addEventListener('abort', () => { try { c.error(new DOMException('stopped', 'AbortError')); } catch { /* over */ } }); try { for (const s of now) { if (typeof s === 'number') await new Promise((r) => setTimeout(r, s)); else if (s === 'cut') return c.error(new TypeError('gone')); else { const all = line.encode(JSON.stringify(s) + '\n'); c.enqueue(all.slice(0, 9)); c.enqueue(all.slice(9)); } } c.close(); } catch { /* nobody is listening */ } } }));
});
beforeEach(() => { script = []; asked = []; read.length = 0; hush.mockClear(); fresh.mockClear(); });

describe('something to learn', () => {
  it('is added without a conversation', async () => {
    script = [{ thread: 'h_1' }, { doing: 'Adding' }, { did: did('Added “Tides”') }, { show: { kind: 'topic', id: 't_1' } }] as Said[]; script = script.filter((s) => typeof s === 'object' && !('doing' in s));
    const t = new Thread(), out = await t.send({ say: 'Tides' }); expect(out).toEqual({ added: { say: 'Tides', topic: 't_1', did: did('Added “Tides”') } }); expect(t.open).toBe(false); expect(t.list).toEqual([]); expect(fresh).toHaveBeenCalled(); expect(read).toEqual([]);
  });
  it('is confirmed aloud to someone who spoke', async () => { script = [{ did: did('Added “Tides”') }, { show: { kind: 'topic', id: 't_1' } }] as Said[]; const t = new Thread(); await t.send({ say: 'Tides', spoken: true }); await t.settled(); expect(read).toEqual(['Added “Tides”']); });
});

describe('a question', () => {
  it('opens as soon as there is something to see, and grows', async () => {
    script = [{ thread: 'h_1' }, { doing: 'Looking in your library' }, 20, { say: 'It is the ' }, { say: 'tilt.' }, 20, { did: did('Moved it to Seasons') }, { say: 'Done.' }] as Said[]; const t = new Thread(), seen: string[] = []; t.watch(() => { const it = t.list[0]; if (it) seen.push(it.doing || it.bits.map((b) => ('words' in b ? b.words : 'did' in b ? '[did]' : '[show]')).join('')); });
    expect(await t.send({ say: 'Why summer?' })).toEqual({}); expect(t.open).toBe(true); expect(t.list[0]!.doing).toBe('Looking in your library'); await t.settled(); const it = t.list[0]!;
    expect(it).toMatchObject({ over: true, doing: '', problem: '', aloud: false }); expect(it.bits).toEqual([{ words: 'It is the tilt.' }, { did: did('Moved it to Seasons') }]); expect(new Set(seen)).toContain('It is the '); expect(read).toEqual([]);
  });
  it('that was tapped is on screen before anything has come back, and so is what goes wrong with it', async () => {
    script = [30, { doing: 'Thinking' }, { say: 'The tilt.' }] as typeof script; const t = new Thread(); t.ask({ say: 'Why summer?' }); expect(t.open).toBe(true); expect(t.list).toMatchObject([{ message: { say: 'Why summer?' }, doing: 'Thinking', over: false }]); await t.settled(); expect(t.list).toMatchObject([{ bits: [{ words: 'The tilt.' }], doing: '', over: true }]);
    script = ['cut']; t.ask({ say: 'And winter?' }); expect(t.list).toHaveLength(2); await t.settled(); expect(t.list[1]).toMatchObject({ over: true, doing: '', bits: [] }); expect(t.list[1]!.problem).toMatch(/offline/);
  });
  it('is answered aloud when it was asked aloud', async () => { script = [{ say: 'It is the tilt of the axis, and nothing else at all. ' }, { say: 'In summer your half leans towards the sun.' }] as Said[]; const t = new Thread(); await t.send({ say: 'Why summer?', spoken: true }); await t.settled(); await new Promise((r) => setTimeout(r, 5)); expect(read).toEqual(['It is the tilt of the axis, and nothing else at all.', 'In summer your half leans towards the sun.']); });
  it('goes on in the same conversation, until some hours have passed', async () => {
    script = [{ thread: 'h_9' }, { say: 'Yes.' }] as Said[]; const t = new Thread(), clock = vi.spyOn(Date, 'now'); clock.mockReturnValue(1_000_000); await t.send({ say: 'One' }); await t.settled(); t.close(); expect(t.open).toBe(false); expect(t.list).toHaveLength(1);
    clock.mockReturnValue(1_000_000 + 90 * 60_000); await t.send({ say: 'Two' }); await t.settled(); expect(asked[1]!.thread).toBe('h_9'); expect(t.list).toHaveLength(2); clock.mockReturnValue(1_000_000 + 5 * 3600_000); await t.send({ say: 'Three' }); await t.settled(); expect(asked[2]!.thread).toBeUndefined(); expect(t.list).toHaveLength(1); clock.mockRestore();
  });
  it('wants an answer and nothing added when it is about an open question', async () => { script = [{ say: 'Because.' }] as Said[]; const t = new Thread(); await t.send({ say: 'What is tilt?', talk: true }); await t.settled(); await t.send({ say: 'Tides' }); await t.settled(); expect(asked.map((a) => a.talk)).toEqual([true, undefined]); });
  it('carries what Scry has to know and they did not say, without showing it', async () => { script = [{ say: 'Because.' }] as Said[]; const t = new Thread(); await t.send({ say: 'Why is that?', aside: 'They had just heard: “It melts.”' }); await t.settled(); expect(asked[0]!.say).toBe('Why is that?\n\n(They had just heard: “It melts.”)'); expect(t.list[0]!.message.say).toBe('Why is that?'); });
  it('belongs to one thing, and to the answer once that has its ID', () => { const a = threadFor({ idea: 'i_1', question: 'q_1' }); expect(threadFor({ idea: 'i_1', question: 'q_1', answer: 'a_1' })).toBe(a); expect(threadFor({ idea: 'i_1', question: 'q_1', answer: 'a_1' })).toBe(a); expect(threadFor({ idea: 'i_2' })).not.toBe(a); expect(threadFor()).toBe(threadFor()); });
});

describe('reading a reply aloud', () => {
  it('says so when there is no voice to be had', async () => {
    const t = new Thread(), it = t.add({ message: { say: 'Why?' }, bits: [{ words: 'The tilt.' }, { words: 'Of the axis.' }] }); await t.read(it); expect(read).toEqual(['The tilt.\n\nOf the axis.']); expect(told).not.toHaveBeenCalled(); expect(it.aloud).toBe(false);
    mute = true; await t.read(it); mute = false; expect(told).toHaveBeenCalledWith('no voice'); expect(it.aloud).toBe(false);
  });
});

describe('a line that goes', () => {
  it('before anything came back: nothing is shown and the words are still theirs', async () => { script = ['cut']; const t = new Thread(); await expect(t.send({ say: 'Why?' })).rejects.toMatchObject({ code: 'offline' }); expect(t.list).toEqual([]); });
  it('partway: what came stays, and the same thing can be tried again', async () => {
    script = [{ say: 'It is ' }, 5, 'cut'] as typeof script; const t = new Thread(); await t.send({ say: 'Why?' }); await t.settled(); expect(t.list[0]).toMatchObject({ problem: 'The connection was lost partway.', over: true }); expect(t.list[0]!.bits).toEqual([{ words: 'It is ' }]);
    script = [{ say: 'The tilt.' }] as Said[]; t.again(t.list[0]!); await new Promise((r) => setTimeout(r, 20)); expect(t.list).toHaveLength(1); expect(t.list[0]).toMatchObject({ problem: '', bits: [{ words: 'The tilt.' }] });
  });
  it('without a sound: it is given up after a while', async () => { vi.useFakeTimers(); script = [{ say: 'It is ' }, 3_000_000] as typeof script; const t = new Thread(); const sent = t.send({ say: 'Why?' }); await vi.advanceTimersByTimeAsync(20); await sent; await vi.advanceTimersByTimeAsync(41_000); vi.useRealTimers(); await t.settled(); expect(t.list[0]).toMatchObject({ over: true, problem: 'The connection was lost partway.' }); });
  it('and a different explanation that never came can be asked for in words, about the same answer', async () => {
    const t = new Thread(), about = { idea: 'i_1', question: 'q_1', answer: 'a_1' }, it = t.add({ message: { say: 'I don’t get this', about }, bits: [{ help: 'i_1', had: [] }] }); t.fail(it, new Problem('model', 'No other explanation came.')); expect(it).toMatchObject({ bits: [], problem: 'No other explanation came.' });
    script = [{ say: 'Think of a drum.' }] as Said[]; t.again(it); await new Promise((r) => setTimeout(r, 20)); expect(asked[0]).toMatchObject({ say: 'I don’t get this', about }); expect(t.list).toHaveLength(1); expect(t.list[0]!.bits).toEqual([{ words: 'Think of a drum.' }]);
  });
  it('or a problem of the server’s own, in its words', async () => { script = [{ say: 'Well, ' }, { problem: 'Your plan has ended. Try again.' }] as Said[]; const t = new Thread(); await t.send({ say: 'Why?' }); await t.settled(); expect(t.list[0]).toMatchObject({ problem: 'Your plan has ended.', spent: true }); });
  it('or the plan, which trying again would not change', () => {
    const t = new Thread(); t.failed({ say: 'Why?' }, new Problem('plan', 'This month’s allowance is used up.', 'New material starts again when your plan renews.')); expect(t.list[0]).toMatchObject({ problem: 'This month’s allowance is used up. New material starts again when your plan renews.', spent: true });
    t.failed({ say: 'Why?' }, new Problem('model', 'Scry did not answer.', 'Try again.')); expect(t.list[1]).toMatchObject({ problem: 'Scry did not answer.', spent: false });
  });
});

it('stops when they stop it, and keeps what was already said', async () => { script = [{ say: 'It is the tilt. ' }, 500, { say: 'And more.' }] as typeof script; const t = new Thread(); await t.send({ say: 'Why?' }); t.stop(); await t.settled(); expect(t.list[0]).toMatchObject({ over: true, problem: '' }); expect(t.list[0]!.bits).toEqual([{ words: 'It is the tilt. ' }]); });
