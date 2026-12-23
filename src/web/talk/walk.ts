/**
 * A session without looking: what is asked, taught and said next, and what is made of everything someone says back.
 * There is no sound and no screen in here, so a whole walk can be tested in a moment. The server decides what comes next, as everywhere.
 */
import { judgeHere } from '../../shared/judge';
import type { IdeaCard, Judgement, Outcome, Question, Reply, Result, Step, Today, TopicRef } from '../../shared/types';
import type { OpName } from '../../server/ops';
import type { In, Out, Problem } from '../lib/api';
import { hintHere } from '../study/hints';
import type { Outbox } from '../study/outbox';
import { keptToday, upcoming, type Done, type Pack } from '../study/plan';
import { after, AGAIN, ALWAYS, begins, count, lesson, missing, MOMENT, numeral, OFFLINE, orderOf, question, reply, SLOW, THERE, verdict, which, worksByEar } from './by-ear';
import { asks, command, nothingElse, urgent, wonders, type Command } from './commands';
import type { Heeding, Lines, Listening, Takes } from './together';

export type WalkPhase = 'opening' | 'ready' | 'asking' | 'judging' | 'told' | 'teaching' | 'talking' | 'over';
export interface WalkView {
  phase: WalkPhase; step: Step | null; question: Question | null; /** The options as they are read out. */ order: number[];
  /** What was understood. */ said: string; /** What is about to be said, so that the words are there before the voice is. */ line: string; judged: Judgement | null; /** The hint they asked for. */ hint: string; /** The part of the picture a lesson is talking about. */ focus: { x: number; y: number; zoom: number } | null;
  /** How many things there are to ask or teach by ear, how many need the screen, and what comes after this. */ ready: number; screen: number; ahead: Step[];
  kept: string[]; /** Why it ended. 'spent': the plan does not pay for its voice and its ears any more. */ ended: 'done' | 'stopped' | 'silent' | 'spent' | null; problem: { message: string; fix: string } | null;
}
/** Scry's voice and ears. */
export interface Hands { tell(lines: Lines, takes: Takes, heeding?: Heeding): Promise<string | null>; hear(o: Listening): Promise<string | null>; /** Have these recorded. Resolves when they are, or cannot be. */ ready(...lines: string[]): Promise<unknown>; /** Why it may not speak any more. */ refused(): Problem | null }
export interface WalkNeeds {
  hands: Hands; now(): number;
  call<N extends OpName>(name: N, input: In<N>): Promise<Out<N>>;
  outbox: Pick<Outbox, 'post' | 'has' | 'ready' | 'waiting'>; pack: { read(): Promise<Pack | null>; keep(p: Pack): void; did(d: Done): void };
  /** Something in the library is different now. */ changed(): void;
  /** Read slower or faster from now on. */ pace(by: number): void;
  /** Resolves when they go on. */ pause(): Promise<void>;
  /** Whether there is a connection, and a promise of the next one. */ offline(): boolean; online(): Promise<void>;
  /** Something they asked about what was just said, answered aloud with `speak`, which gives true once they have heard enough. */ ask(said: string, about: { topic: string; idea: string; question?: string; answer?: string }, speak: (reply: AsyncIterable<string>) => Promise<boolean>): Promise<void>;
  /** The sound of a result. */ feel(outcome: Outcome): void;
}

/** How long someone may think before the question is asked once more, and then before Scry gives up on them. */
const THINK = 14_000, LAST = 9_000;
/** Silence is hard to read when nobody is looking at the screen, so after this long Scry says that it is thinking: about a question of theirs, or about an answer. */
const SOON = 1300, LATER = 2600;
/** How long to find out what someone wants, when their words are not on the list, before they are taken as they always were. A request is short: more words than this are an answer. */
const ASIDE = 1500, SHORT = 30;
/** Words between which people breathe, look around and remember. */
const BREATH = 2300, sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
type On = 'next' | 'stopped' | 'silent' | 'missed';
interface Last { key: string; question: string; idea: string; topic: string; done: Done; sent: Promise<Result>; id: string; judged: Judgement }

export class Walk {
  /** Every idea met on this walk, for the pictures at the end. */
  readonly met = new Map<string, { idea: IdeaCard; topic: TopicRef }>();
  view: WalkView = { phase: 'opening', step: null, question: null, order: [], said: '', line: '', judged: null, hint: '', focus: null, ready: 0, screen: 0, ahead: [], kept: [], ended: null, problem: null };
  private plan: Step[] = []; private done: Done[] = []; private skipped = new Set<string>(); private today: Today | null = null; private last: Last | null = null;
  private asked = 0; private heard = 0; private over = false; private watchers = new Set<() => void>();
  constructor(private need: WalkNeeds) {}

  subscribe = (f: () => void) => { this.watchers.add(f); return () => { this.watchers.delete(f); }; };
  private is(phase: WalkPhase) { return this.view.phase === phase; }
  private set(to: Partial<WalkView>) { this.view = { ...this.view, ...to }; for (const f of this.watchers) f(); }

  // ── What there is ─────────────────────────────────────────────────────────

  /** Find out what there is to do by ear. */
  async open(): Promise<void> {
    this.set({ phase: 'opening', problem: null }); const fresh = this.load(), [kept] = await Promise.all([this.need.pack.read().catch(() => null), this.need.outbox.ready]);
    const unsent = (kept?.done ?? []).filter((d) => this.need.outbox.has(d.key)).map((d) => ({ ...d, known: false })); this.done = [...unsent, ...this.done];
    if (!(await fresh) && kept) { this.plan = kept.steps; this.today = kept.today; }
    this.count(); if (!this.is('opening') || !this.today) return; this.set({ phase: 'ready', problem: null }); await this.prepare(this.coming()[0]);
    // Better known now than after the first answer.
    const no = this.need.hands.refused(); if (no && this.is('ready')) await this.spent(no, 'over');
  }
  /** Have its first words ready, so that it begins at once. */
  private prepare(step?: Step, ...more: string[]) { return this.need.hands.ready(...(step ? [step.do === 'ask' ? String(question(step.question, step)[0]) : opening(step)] : []), ...more); }
  private async load(): Promise<boolean> {
    const n = ++this.asked, had = new Set(this.done.filter((d) => !this.need.outbox.has(d.key)).map((d) => d.key));
    try {
      const got = await this.need.call('study', { n: 40 }); if (n < this.heard) return true; this.heard = n;
      this.plan = got.steps; this.today = got.today; for (const d of this.done) if (had.has(d.key)) d.known = true;
      this.need.pack.keep({ at: this.need.now(), steps: got.steps, today: got.today, done: this.done.filter((d) => !d.known) }); this.count(); return true;
    } catch (e) { const p = e as Partial<Problem>; if (this.view.phase === 'opening') this.set({ problem: { message: p.message ?? 'Scry did not answer.', fix: p.fix ?? 'Try again.' }, ...(p.code === 'plan' ? { phase: 'over', ended: 'spent' } : {}) }); return false; }
  }
  private coming() { return upcoming(this.plan.filter((s) => worksByEar(s) && !this.skipped.has(s.idea.id)), this.done).filter((s) => !this.skipped.has(s.idea.id)); }
  private count() { const by = this.coming(); this.set({ ready: by.length, ahead: by.filter((s) => s.idea.id !== this.view.step?.idea.id).slice(0, 3), screen: upcoming(this.plan.filter((s) => !worksByEar(s)), []).length, kept: keptToday(this.today?.kept ?? [], this.done) }); }

  // ── The walk ──────────────────────────────────────────────────────────────

  /** Go, until there is nothing left, they say stop, or nobody is there. `note`: something they have to know first. */
  async begin(note = ''): Promise<void> {
    if (this.view.phase !== 'ready' && this.view.phase !== 'over') return; this.over = false; this.set({ phase: 'talking', step: null, line: note, ended: null, problem: null }); if (note) await this.need.hands.tell([note], heeded).catch(() => null); let why: WalkView['ended'] = 'done', met = false;
    while (!this.over) {
      if (this.need.offline()) { await this.trouble({ code: 'offline' }); continue; }
      const step = this.coming()[0] ?? (await this.wait()); if (!step || this.over) break; met = true; this.met.set(step.idea.id, step);
      let on: On; try { const no = this.need.hands.refused(); if (no) throw no; on = step.do === 'learn' ? await this.teach(step) : await this.ask(step, step.question); } catch (e) { if ((e as Partial<Problem>).code !== 'plan') { await this.trouble(e); continue; } await this.spent(e as Problem); why = 'spent'; break; }
      if (on === 'stopped' || on === 'silent') { why = on; break; }
    }
    if (!this.over) await this.finish(why, met);
  }
  /** Leave without a word. */
  leave() { this.over = true; }

  /** Nothing is known to come next: hear what the server makes of the last answers. */
  private async wait(): Promise<Step | undefined> {
    for (let n = 0; n < 40 && this.done.some((d) => !d.known && this.need.outbox.has(d.key)) && !this.need.outbox.waiting(); n++) await sleep(100);
    if (this.done.some((d) => !d.known)) await this.load(); return this.coming()[0];
  }

  private async ask(step: Step, q: Question, already = false): Promise<On> {
    const { need } = this, { hands } = need, began = need.now(), key = `${step.key}:${began}`.slice(-80), lines = question(q, step), about = `${step.topic.title}. ${q.prompt}`, slow = q.body.kind === 'recite' || q.body.kind === 'spell';
    this.set({ phase: 'asking', step, question: q, order: orderOf(q, step.key), said: '', judged: null, hint: '', focus: null }); this.count();
    this.prepare(this.view.ahead[0], ...ALWAYS);
    /** Whether these words, said before the question was over, can only be meant as an answer. */
    const plainly = (said: string) => { const r = reply(q, step.key, said); return !!r && (!!r.pick || judgeHere(q, r)?.outcome === 'right'); };
    /** Whether nobody has to think about what these words are. */
    const clear = (said: string) => { const r = reply(q, step.key, said); return !!r && (r.pick ? nothingElse(r.text, said) : (judgeHere(q, r)?.outcome ?? 'miss') !== 'miss' || said.split(/\s+/).length > SHORT); };
    const enough = (said: string) => plainly(said) || urgent(command(said));
    let saying: Lines | null = lines, silences = 0, unclear = 0, lost = 0, help: 0 | 1 = 0, hint = '';
    for (;;) {
      let said: string | null = saying ? await hands.tell(saying, (s, { knew }) => { const c = command(s); return plainly(s) || (c ? !['um', 'here'].includes(c) : knew); }, { about, enough }) : null; if (this.over) return 'stopped';
      if (!said) try { said = await hands.hear({ about, enough, wait: silences > 1 ? LAST : THINK, pause: slow ? BREATH : undefined, aside: (s) => !plainly(s) && ['um', 'wait'].includes(command(s)!) }); } catch (e) { if (need.offline() || ['slow', 'plan'].includes((e as Partial<Problem>).code!) || ++lost > 1) throw e; saying = [AGAIN]; continue; }
      if (this.over) return 'stopped';
      if (said === null) { saying = lines; continue; }                                              // it was paused
      const listed: Command | null = command(said), meant: Out<'meant'> | null | undefined = said && !listed && !clear(said) ? await this.meant(q, step.key, said) : undefined; if (this.over) return 'stopped';
      // What was said to somebody else is silence.
      if (!said || meant?.means === 'other') { if (++silences > 2) return 'silent'; saying = silences === 1 ? lines : [THERE]; continue; }
      // "Yes" is an answer, unless they were just asked whether they are there.
      let c: Command | null = plainly(said) ? null : listed; if (c === 'here' && silences < 2) c = null; let given: Reply | null = null; silences = 0;
      const wants: Out<'meant'>['means'] = meant?.means ?? (meant === null && wonders(said) ? 'ask' : 'answer');
      if (wants === 'ask') { const on = await this.talk(said, step, q); if (on) return on; this.set({ phase: 'asking', said: '', line: '' }); saying = lines; continue; }
      if (wants !== 'answer') c = wants;
      if (c === 'stop') return 'stopped';
      if (c === 'skip') { this.skipped.add(step.idea.id); this.count(); return 'next'; }
      if (c === 'pause') { await need.pause(); saying = lines; continue; }
      if (c === 'slower' || c === 'faster') { need.pace(c === 'slower' ? -1 : 1); saying = lines; continue; }
      if (c === 'repeat' || c === 'here' || c === 'on') { saying = lines; continue; }
      if (c === 'wait' || c === 'um' || c === 'known') { saying = null; continue; }
      if (c === 'right' || c === 'wrong') { saying = [...(await this.rule(c)), ...lines]; continue; }
      if (c === 'hint') { help = 1; hint ||= await this.hint(q); this.set({ hint }); saying = [hint]; continue; }
      if (c === 'unknown') given = { text: '', how: 'gave_up' }; else given = reply(q, step.key, said, meant?.pick);
      if (!given) { if (++unclear > 2) { this.skipped.add(step.idea.id); return 'next'; } saying = [which(q)]; continue; }

      const judged = await this.judge(step, q, given, { key, already, help, took: need.now() - began, said }); if (this.over) return 'stopped';
      // Somebody has to think about it for longer than a walk should wait. It still counts when it comes.
      if (!judged) { if (need.offline()) await this.trouble({ code: 'offline' }); else await hands.tell(['That one takes longer to judge. Let’s go on.'], () => false); return this.over ? 'stopped' : 'next'; }
      // They thought they knew it. The lesson says what was missing better than a result would.
      if (already && judged.outcome === 'miss') return 'missed';
      return this.tellHow(step, q, given, judged, key, help);
    }
  }
  /** What they want whose words are not on the list. null when nobody can say in time. */
  private async meant(q: Question, key: string, said: string): Promise<Out<'meant'> | null> { return this.need.offline() ? null : Promise.race([this.need.call('meant', { question: q.id, said: said.slice(0, 1000), order: orderOf(q, key) }).catch(() => null), sleep(ASIDE).then(() => null)]); }
  private async hint(q: Question): Promise<string> { return (await Promise.race([this.need.call('hint', { question: q.id, so_far: '' }).then((r) => r.hint, () => ''), sleep(4000).then(() => '')])) || hintHere(q); }

  /** What this device can judge is judged at once. The rest waits for the server. null when nobody can say yet. */
  private async judge(step: Step, q: Question, given: Reply, o: { key: string; already: boolean; help: 0 | 1; took: number; said: string }): Promise<Judgement | null> {
    const { need } = this, { key, already, help, took, said } = o, here = judgeHere(q, given), soft = (j: Judgement) => (help && j.outcome === 'right' ? { ...j, outcome: 'close' as const } : j);
    const done: Done = { key, idea: step.idea.id, outcome: 'waiting', step: step.do === 'ask' ? step : { do: 'ask', key: step.key, because: step.because, idea: step.idea, topic: step.topic, question: q, recall: null }, known: false };
    this.done.push(done); const settle = (outcome: Done['outcome']) => { done.outcome = outcome; need.pack.did(done); this.count(); };
    const sent = need.outbox.post<Result>('answer', { question: q.id, reply: given, already, help, took: Math.round(Math.min(3_600_000, Math.max(0, took))), because: step.because, key }, { key });
    const last: Last = { key, question: q.id, idea: step.idea.id, topic: step.topic.id, done, sent: sent.done, id: '', judged: here ?? { outcome: 'miss', parts: [], note: '', by: 'waiting', sure: false, ms: 0 } }; this.last = last;
    const arrived = sent.done.then((r) => { last.id = r.id; if (last.judged.by !== 'you') { last.judged = r; settle(r.outcome); } need.changed(); void this.load(); return r; });
    if (here) { settle(soft(here).outcome); this.set({ said, judged: soft(here) }); arrived.catch(() => {}); return soft(here); }
    settle('waiting'); this.set({ phase: 'judging', said });
    const known = Promise.race([arrived.catch((): null => { this.done = this.done.filter((d) => d !== done); return null; }), sent.waits.then((): null => null)]);
    if ((await Promise.race([known, sleep(LATER).then(() => MOMENT)])) === MOMENT) await need.hands.tell([MOMENT], () => false);
    return known;
  }

  /** How it went, what was missing, and whatever they want to say about it. */
  private async tellHow(step: Step, q: Question, given: Reply, judged: Judgement, key: string, help: 0 | 1): Promise<On> {
    const { need } = this, first = verdict(judged, given, help), last = this.last!; this.set({ phase: 'told', judged, line: first ?? missing(q, judged, given, step.key)[0] ?? '' }); if (first) need.feel(judged.outcome);
    // One sentence about what they actually said, if it comes while the first word is spoken.
    const note = judged.by === 'model' && judged.outcome !== 'right' && given.how !== 'gave_up' ? Promise.race([last.sent.then((r) => need.call('remark', { answer: r.id })).then((r) => r.note, () => ''), sleep(2600).then(() => '')]) : Promise.resolve('');
    const all = async function* (): AsyncGenerator<string | { rest: number }> { if (first) yield first; yield* missing(q, judged, given, step.key, await note); yield { rest: judged.outcome === 'right' ? 260 : 900 }; };
    return this.say(() => all(), step);
  }
  /** Say something that needs no answer. They may still talk over it: to hear it again, to go on, to object, or to ask about it. */
  private async say(lines: () => Lines, step: Step): Promise<On> {
    const { hands } = this.need; let saying: Lines = lines();
    for (;;) {
      const said = await this.heed(await hands.tell(saying, heeded, HURRY)); if (this.over) return 'stopped'; if (!said) return 'next';
      const c = command(said);
      if (c === 'stop') return 'stopped';
      if (c === 'right' || c === 'wrong') saying = await this.rule(c);
      else if (await this.again(c)) saying = lines();
      else { if (asks(said) && c === null) { const on = await this.talk(said, step); if (on) return on; } return 'next'; }
    }
  }
  /** They want the same thing once more, now, slower, or after a break. */
  private async again(c: Command | null): Promise<boolean> { if (c === 'pause') await this.need.pause(); if (c === 'slower' || c === 'faster') this.need.pace(c === 'slower' ? -1 : 1); return ['pause', 'slower', 'faster', 'repeat', 'wait'].includes(c!); }
  /** "Wait" while something is being said: be quiet until they say what they want, or for a while. */
  private async heed(said: string | null): Promise<string | null> { while (said && command(said) === 'wait' && !this.over) said = (await this.need.hands.hear({ ...HURRY, wait: LAST, aside: (s) => ['um', 'wait'].includes(command(s)!) }).catch(() => null)) || 'repeat'; return said; }
  /** "Why?" and the like: Scry answers out loud, and then goes on. `open`: the question they have not answered yet, which must not be given away. */
  private async talk(said: string, step: Step, open?: Question): Promise<On | null> {
    const { hands } = this.need, last = this.last?.idea === step.idea.id ? this.last : null; let cut: string | null = null, begun = false, moment: Promise<string | null> = Promise.resolve(null); this.set({ phase: 'talking', said, line: said });
    const reply = this.need.ask(said, { topic: step.topic.id, idea: step.idea.id, ...(open ? { question: open.id } : last?.id ? { question: last.question, answer: last.id } : {}) }, async (words) => { begun = true; cut = (await moment) ?? (await hands.tell(words, heeded, HURRY)); return cut !== null; });
    reply.catch(() => {}); const early = sleep(SOON).then(async () => { if (begun || this.over) return reply; moment = hands.tell([MOMENT], heeded, HURRY); cut = await moment; return cut === null ? reply : undefined; }); early.catch(() => {});
    try { await Promise.race([reply, early]); } catch (e) { if ((e as { code?: string }).code === 'voice') throw e; await moment.catch(() => null); await hands.tell(['I could not find out.'], () => false); }
    if (this.over) return 'stopped'; const c = cut && command(cut); if (c === 'stop') return 'stopped'; if (cut && !c && asks(cut)) return this.talk(cut, step, open); return null;
  }

  private async teach(step: Extract<Step, { do: 'learn' }>, missed = false): Promise<On> {
    const { need } = this, began = need.now(), parts = lesson(step), key = `${step.key}:${began}:taught`.slice(-80);
    this.set({ phase: 'teaching', step, question: null, order: [], said: '', line: missed ? '' : opening(step), judged: null, hint: '', focus: null }); this.count();
    for (let i = 0; i < parts.length;) {
      this.set({ phase: 'teaching', focus: parts[i]!.focus }); if (parts[i + 1]) need.hands.ready(parts[i + 1]!.say);
      const said = await this.heed(await need.hands.tell([...(i === 0 && !missed ? [opening(step)] : []), parts[i]!.say, { rest: 450 }], (s, how) => heeded(s, how) || (!missed && command(s) === 'known'), { ...HURRY, about: `${step.topic.title}. ${step.idea.title}` })); if (this.over) return 'stopped';
      const c = said ? command(said) : null; if (c === 'stop') return 'stopped'; if (await this.again(c)) continue;
      // “I know this”: ask, and teach only if they do not.
      if (c === 'known' && !missed) { const on = await this.ask(step, step.prove ?? after(step)!, true); return on === 'missed' ? this.teach(step, true) : on; }
      if (said && !c && asks(said)) { const on = await this.talk(said, step); if (on) return on; }
      i++;
    }
    const done: Done = { key, idea: step.idea.id, outcome: 'taught', step, known: false }, sent = need.outbox.post('learned', { idea: step.idea.id, took: Math.round(Math.min(3_600_000, need.now() - began)), ...(step.lesson ? { lesson: step.lesson.id } : {}) }, { key });
    this.done.push(done); need.pack.did(done); need.changed(); await Promise.race([sent.done.then(() => this.load(), () => false), sent.waits, sleep(1200)]); if (this.over) return 'stopped';
    const planned = this.coming().find((s) => s.do === 'ask' && s.idea.id === step.idea.id);
    if (planned?.do === 'ask') return this.ask(planned, planned.question);
    return this.ask({ do: 'ask', key: `${step.key}:first`, because: 'new', idea: step.idea, topic: step.topic, question: after(step)!, recall: null }, after(step)!);
  }

  /** “I was right” is always honoured, at once. */
  private async rule(c: 'right' | 'wrong'): Promise<string[]> {
    const last = this.last, outcome: Outcome = c === 'right' ? 'right' : 'miss'; if (!last) return [];
    last.judged = { ...last.judged, by: 'you', outcome }; last.done.outcome = outcome; this.need.pack.did(last.done); this.count(); if (this.view.phase === 'told') { this.set({ judged: last.judged }); this.need.feel(outcome); }
    const key = `${last.key}:overrule:${this.need.now()}`; void this.need.outbox.post('overrule', last.id ? { outcome, answer: last.id } : { outcome }, { key, ...(last.id ? {} : { of: last.key }) }).done.then(() => { this.need.changed(); void this.load(); }, () => {});
    return [c === 'right' ? 'Counted as right.' : 'It will come back.'];
  }

  /** Something is in the way: say what, wait until it is gone, and take up where it was. */
  private async trouble(e: unknown): Promise<void> {
    const p = e as { code?: string; message?: string; fix?: string }, offline = p.code === 'offline' || p.code === 'slow'; if (this.over) return;
    const [message, fix] = p.code === 'slow' ? SLOW : offline ? OFFLINE : [p.message || 'Something went wrong.', p.fix || 'Try again.'], problem = { message: message!, fix: fix! };
    this.set({ problem }); if (p.code !== 'voice') await this.need.hands.tell([problem.message, problem.fix], () => false).catch(() => null); if (this.over) return;
    await (offline ? this.need.online() : this.need.pause()); this.set({ problem: null });
  }

  /** Its voice and its ears have to be paid for. Studying with the screen has not. */
  private async spent(why: Problem, phase = this.view.phase): Promise<void> { const still = await this.load(); this.set({ phase, ended: 'spent', problem: { message: why.message, fix: still ? 'You can still study on the screen.' : why.fix } }); }

  private async finish(why: NonNullable<WalkView['ended']>, met: boolean) {
    if (this.done.some((d) => !d.known)) await Promise.race([this.wait(), sleep(1500)]); if (this.over) return;
    const { screen, kept, problem } = this.view, n = kept.length; this.set({ phase: 'over', ended: why, step: this.view.step, question: null, said: '', focus: null });
    await this.need.hands.tell([problem?.message ?? '', problem?.fix ?? '', why === 'silent' ? 'I’ll stop here.' : why === 'done' ? (met ? 'That was the last one.' : 'Nothing to ask by ear right now.') : '', n ? `You kept ${count(n, 'idea')} today.` : why === 'stopped' ? 'That’s all for now.' : '', why === 'done' && screen ? `${begins(numeral(screen))} more ${screen === 1 ? 'needs' : 'need'} the screen.` : ''].filter(Boolean), () => false).catch(() => null);
  }
}

const HURRY: Heeding = { enough: (said) => urgent(command(said)) };
/** Something that changes what happens now, said while Scry is telling them something. Anything else is not for Scry. A short sound is only believed to be a question when it has the words of one. */
const heeded: Takes = (said, { brief }) => { const c = command(said); return c ? !['um', 'here', 'unknown', 'known', 'hint'].includes(c) : asks(said) && (!brief || said.trim().split(/\s+/).length > 2); };
/** Said before a lesson, so that nobody mistakes it for a question. */
const opening = (step: Step) => (step.because === 'easier' ? 'Here it is another way.' : `Something new: ${step.idea.title.replace(/[.!?]+$/, '')}.`);
