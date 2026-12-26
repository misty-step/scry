/**
 * One sitting: the order of events while studying. No drawing and no browser here, only what is on screen, what was said,
 * how it was judged and what is next. What the app can judge by itself never waits for the server, and nothing is lost without one.
 */
import { judgeHere, missedIn } from '../../shared/judge';
import type { Did, IdeaCard, Judgement, Outcome, Question, Reply, Result, Step, Today, TopicRef } from '../../shared/types';
import type { In, Out } from '../lib/api';
import type { OpName } from '../../server/ops';
import { hintHere } from './hints';
import type { Outbox } from './outbox';
import { keptToday, upcoming, type Done, type Pack } from './plan';

/** guess: before a lesson, never counted · whole: the lesson is over and the picture stands there · told: answered */
export type Phase = 'opening' | 'guess' | 'lesson' | 'whole' | 'ask' | 'judging' | 'told' | 'end';
export interface Remark { note: string; like: IdeaCard | null }
export interface Told {
  key: string; reply: Reply; judged: Judgement;
  /** Discussion can refer to an answer while the corrected schedule is still on its way. */
  answerId?: string;
  result: Result | null;
  /** The better sentence: undefined while it may still come. */ remark?: Remark | null;
}
export interface View {
  phase: Phase; step: Step | null; question: Question | null;
  /** They said they knew it, so this comes before any lesson. */ already: boolean;
  /** They did not know it after all, and are being taught. */ missed: boolean;
  /** null: not asked for · '': on its way */ hint: string | null; help: 0 | 1 | 2;
  told: Told | null; ahead: Step[]; today: Today | null; kept: string[];
  problem: { code: string; message: string; fix: string } | null;
}
export interface Needs {
  call<N extends OpName>(name: N, input: In<N>, init?: { signal?: AbortSignal }): Promise<Out<N>>;
  outbox: Outbox; now(): number;
  pack: { read(): Promise<Pack | null>; keep(p: Pack): void; did(d: Done): void };
  /** Something in the library is different now. */ changed(): void;
  /** Say what was done, with a way back when there is one. */ tell(say: string, did?: Did): void;
}
export interface Asked { topic?: string; more?: boolean; first?: string }
type Offer = NonNullable<Today['offer']>;

/** Long enough for the grains to come home before the app does any work of its own. */
const MOMENT = 950;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, Math.max(0, ms)));
const HOUR = 3_600_000;

/** A drawn lesson that has them guess on the way needs no guess before it: it would be the same question twice. */
const asksItself = (step: Step) => step.do === 'learn' && step.lesson?.body.kind === 'steps' && step.lesson.body.steps.slice(0, -1).some((x) => x.guess);

export class Sitting {
  view: View = { phase: 'opening', step: null, question: null, already: false, missed: false, hint: null, help: 0, told: null, ahead: [], today: null, kept: [], problem: null };
  /** Every idea met here, for the pictures at the end. */
  readonly met = new Map<string, { idea: IdeaCard; topic: TopicRef }>();
  private plan: Step[] = []; private done: Done[] = []; private watchers = new Set<() => void>();
  private turn = 0; private began = 0; private away = 0; private hiddenAt = 0; private askedFor = 0; private heard = 0; private toldAt = 0;
  private guessedRight: boolean | null = null; private ruled = new Set<string>();
  private extra: { on: boolean; idea?: string; only: Set<string> | null };
  private started = false; private restored: () => void = () => {}; private readonly ready = new Promise<void>((r) => { this.restored = r; });
  constructor(private need: Needs, private asked: Asked = {}) { this.extra = { on: !!asked.more, only: null }; }

  subscribe = (f: () => void) => { this.watchers.add(f); return () => { this.watchers.delete(f); }; };
  private is(phase: Phase) { return this.view.phase === phase; }
  private set(to: Partial<View>) { this.view = { ...this.view, ...to }; for (const f of this.watchers) f(); }

  // ── Beginning ─────────────────────────────────────────────────────────────

  async open(): Promise<void> {
    if (this.started) return; this.started = true;
    const fresh = this.load(), [pack] = await Promise.all([this.need.pack.read().catch(() => null), this.need.outbox.ready]);
    this.done = [...(pack?.done ?? []).filter((d) => this.need.outbox.has(d.key)).map((d) => ({ ...d, known: false })), ...this.done]; this.restored();
    // A fresh plan is worth a short wait. After that, what is kept here is better than an empty screen.
    const recent = pack && this.need.now() - pack.at < 12 * HOUR; await Promise.race([fresh, sleep(recent ? 450 : 2500)]);
    if (this.view.phase !== 'opening' || this.heard) return;
    if (pack) {
      this.plan = this.lead(pack.steps.filter((s) => !this.asked.topic || s.topic.id === this.asked.topic)); this.set({ today: pack.today });
      const next = this.next_(); if (next) { this.go(next); return; }
    }
    if (!(await fresh) && this.is('opening')) this.finish();
  }

  /** Ask the server what is next, now that it knows more. False when it could not say. */
  async load(): Promise<boolean> {
    const n = ++this.askedFor, extra = this.extra, had = new Set(this.done.filter((d) => !this.need.outbox.has(d.key)).map((d) => d.key));
    try {
      let got = await this.need.call('study', { n: 40, topic: this.asked.topic, more: extra.on, first: this.asked.first });
      // They asked for this topic by name, so if nothing in it is due, look at it early rather than say no.
      if (!got.steps.length && this.asked.topic && !extra.on && !this.done.length) { this.extra = { on: true, only: null }; got = await this.need.call('study', { n: 40, topic: this.asked.topic, more: true }); }
      await this.ready; if (n < this.heard) return true; this.heard = n;
      this.plan = this.lead(this.portion(got.steps)); for (const d of this.done) if (had.has(d.key)) d.known = true;
      this.set({ today: got.today, problem: null, kept: keptToday(got.today.kept, this.done), ahead: this.others(this.view.step) });
      if (!this.asked.topic && !this.extra.on) this.need.pack.keep({ at: this.need.now(), steps: got.steps, today: got.today, done: this.done.filter((d) => !d.known) });
      if (this.view.phase === 'opening' || this.view.phase === 'end') { const next = this.next_(); if (next) this.go(next); else this.finish(); }
      return true;
    } catch (e) {
      const p = e as { code?: string; message?: string; fix?: string };
      if (this.view.phase === 'opening' || this.view.phase === 'end') this.set({ problem: { code: p.code ?? 'broken', message: p.message ?? 'Scry did not answer.', fix: p.fix ?? 'Try again.' } });
      return false;
    }
  }
  /** Past the day's plan they asked for one more thing, not for everything: the idea named, or a handful early. */
  private portion(steps: Step[]): Step[] {
    const x = this.extra; if (!x.on) return steps;
    if (!x.only && steps.length) { const named = steps.find((s) => s.idea.id === x.idea) ?? steps[0]!; x.only = new Set(named.do === 'learn' ? [named.idea.id] : steps.filter((s) => s.do === 'ask').slice(0, 8).map((s) => s.idea.id)); }
    return steps.filter((s) => x.only?.has(s.idea.id));
  }
  /** The question they came for goes first. */
  private lead(steps: Step[]): Step[] { const n = steps.findIndex((s) => s.do === 'ask' && s.question.id === this.asked.first); return n > 0 ? [steps[n]!, ...steps.slice(0, n), ...steps.slice(n + 1)] : steps; }
  private next_() { return upcoming(this.plan, this.done)[0]; }
  private others(than: Step | null) { return upcoming(this.plan, this.done).filter((s) => s.idea.id !== than?.idea.id).slice(0, 4); }

  private go(step: Step) {
    this.turn++; this.began = this.need.now(); this.away = 0; this.guessedRight = null; this.met.set(step.idea.id, { idea: step.idea, topic: step.topic });
    const phase: Phase = step.do === 'ask' ? 'ask' : step.guess && step.because === 'new' && !asksItself(step) ? 'guess' : 'lesson';
    this.set({ phase, step, question: step.do === 'ask' ? step.question : phase === 'guess' ? step.guess : null, already: false, missed: false, hint: null, help: 0, told: null, problem: null, ahead: this.others(step) });
  }
  private finish() { this.turn++; this.extra = { on: false, only: null }; this.set({ phase: 'end', step: null, question: null, told: null, hint: null, ahead: [], kept: keptToday(this.view.today?.kept ?? [], this.done) }); }

  // ── Answering ─────────────────────────────────────────────────────────────

  answer(given: Partial<Reply>): void {
    const { phase, step, question: q, already } = this.view; if (phase !== 'ask' || !step || !q) return;
    const reply: Reply = { text: '', how: 'typed', ...given }, help = this.view.help;
    const key = `${step.key}:${this.began}`.slice(-80), here = judgeHere(q, reply);
    const done: Done = { key, idea: step.idea.id, outcome: 'waiting', step: step.do === 'ask' ? step : { do: 'ask', key: step.key, because: step.because, idea: step.idea, topic: step.topic, question: q, recall: null }, known: false, ...(here?.diff && q.body.kind === 'recite' ? { missed: missedIn(q.body.line, here.diff).flat() } : {}) };
    this.done.push(done); const settle = (outcome: Done['outcome']) => { done.outcome = outcome; this.need.pack.did(done); this.set({ kept: keptToday(this.view.today?.kept ?? [], this.done) }); };
    const sent = this.need.outbox.post<Result>('answer', { question: q.id, reply, already, help, took: this.took(), because: step.because, key }, { key });
    if (here) { const judged = help && here.outcome === 'right' ? { ...here, outcome: 'close' as const } : here; settle(judged.outcome); this.tell(key, reply, judged, null); } else { settle('waiting'); this.set({ phase: 'judging' }); }

    const turn = this.turn, still = () => this.turn === turn && (this.view.phase === 'judging' || this.view.told?.key === key);
    void sent.waits.then(() => { if (still() && this.view.phase === 'judging') this.tell(key, reply, { outcome: 'miss', parts: [], note: '', by: 'waiting', sure: false, ms: 0 }, null); });
    void sent.done.then((result) => {
      // A correction queued behind this answer will bring its own schedule.
      if (this.ruled.has(key)) {
        const t = this.view.told;
        if (t?.key === key) this.set({ told: { ...t, answerId: result.id } });
        return;
      }
      settle(result.outcome); this.need.changed();
      if (!still()) { void this.load(); return; }
      this.tell(key, reply, result, result);
      // The plan is newer now. The grains come first: ask for it once they are home.
      void sleep(this.toldAt + MOMENT - this.need.now()).then(() => this.load());
    }, (e: unknown) => {
      this.done = this.done.filter((d) => d !== done); const p = e as { message?: string; fix?: string };
      if (still() && this.view.phase === 'judging') { this.need.tell([p.message ?? 'That answer did not arrive.', p.fix].filter(Boolean).join(' ')); this.next(true); }
    });
  }
  private took() { return Math.round(Math.min(HOUR, Math.max(0, this.need.now() - this.began - this.away))); }
  private tell(key: string, reply: Reply, judged: Judgement, result: Result | null) {
    // They thought they knew it. The lesson says what was missing better than a result would.
    if (this.view.already && judged.outcome === 'miss' && judged.by !== 'waiting') { this.set({ phase: 'lesson', missed: true, question: null, told: null, already: false }); return; }
    const was = this.view.told?.key === key ? this.view.told : null; if (!was) this.toldAt = this.need.now();
    this.set({ phase: 'told', told: { key, reply, judged, result, answerId: result?.id, remark: was?.remark ?? null } });
    if (result && result.by === 'model' && result.outcome !== 'right' && !was?.result) void this.explainMiss(key, result);
  }
  /** One sentence about what they actually said, if it comes while they are still reading. */
  private async explainMiss(key: string, result: Result) {
    const put = (remark: Remark | null | undefined) => { const t = this.view.told; if (t?.key === key && !this.ruled.has(key)) this.set({ told: { ...t, remark } }); };
    put(undefined);
    try {
      const said = await Promise.race([this.need.call('remark', { answer: result.id }), sleep(4000)]); if (!said?.note) { put(null); return; }
      const like = said.like ? await Promise.race([this.need.call('idea', { id: said.like.id }).catch(() => null), sleep(1200)]) : null;
      put({ note: said.note, like: like ?? (said.like ? ({ ...said.like, picture: null, glyph: said.like.title.slice(0, 1) } as IdeaCard) : null) });
    } catch { put(null); }
  }

  async hint(soFar = ''): Promise<void> {
    const { phase, question: q, hint, help } = this.view, turn = this.turn; if (phase !== 'ask' || !q || hint !== null) return;
    this.set({ hint: '', help: help || 1 });
    const said = await Promise.race([this.need.call('hint', { question: q.id, so_far: soFar }).then((r) => r.hint, () => ''), sleep(5000).then(() => '')]);
    if (turn === this.turn && this.view.hint === '') this.set({ hint: said || hintHere(q) });
  }

  /** Go on. If nothing is known to be next, wait for what the server makes of the last answer. */
  next(now = false): void {
    if (this.view.phase !== 'told' && !now) return;
    const next = this.next_(); if (next) { this.go(next); return; }
    if (this.done.every((d) => d.known)) { this.finish(); return; }
    this.turn++; this.set({ phase: 'opening', step: null, question: null, told: null });
    void (async () => { for (let n = 0; n < 40 && this.done.some((d) => !d.known && this.need.outbox.has(d.key)) && !this.need.outbox.waiting(); n++) await sleep(100); if (!(await this.load()) && this.is('opening')) this.finish(); })();
  }

  // ── After an answer ───────────────────────────────────────────────────────

  /** Always honoured, at once. */
  overrule(outcome: Outcome): void {
    const t = this.view.told, d = this.done.find((x) => x.key === t?.key); if (!t || !d) return;
    d.outcome = outcome; this.need.pack.did(d); this.ruled.add(t.key); const judged: Judgement = { ...t.judged, by: 'you', outcome, parts: t.judged.parts.map((p) => ({ ...p, got: outcome === 'right' ? 'yes' : p.got })) };
    this.set({ told: { ...t, judged, result: null, remark: null }, kept: keptToday(this.view.today?.kept ?? [], this.done) });
    void this.about<Result>('overrule', { outcome }, t).done.then((result) => { const now = this.view.told; if (now?.key === t.key && now.judged === judged) this.set({ told: { ...now, result, answerId: result.id } }); this.need.changed(); void this.load(); }, () => {});
  }
  /** The question was at fault, so what it cost is taken back. */
  bad(why = ''): void {
    const { told: t, question: q } = this.view, d = this.done.find((x) => x.key === t?.key); if (!t || !q || !d) return;
    d.outcome = 'waiting'; this.need.pack.did(d); this.ruled.add(t.key);
    this.say(this.about<{ did: Did }>('doubt', { question: q.id, why }, t), 'Taken back. It will be put right before it is asked again.'); this.next();
  }
  putAway(): void {
    const step = this.view.step; if (!step) return;
    const key = `away:${step.idea.id}:${this.need.now()}`; this.done.push({ key, idea: step.idea.id, outcome: 'waiting', step, known: false });
    this.say(this.need.outbox.post<{ did: Did }>('archive', { ids: [step.idea.id] }, { key }), `Put away “${step.idea.title}”.`); this.next(true);
  }
  /** Ask for a different explanation. It arrives as a lesson of its own. */
  explain(said = ''): void {
    const { step, told: t } = this.view; if (!step) return;
    this.need.outbox.post('make_lesson', { idea: step.idea.id, kind: 'steps', purpose: 'help', about: said.slice(0, 500) }, { key: `help:${step.idea.id}:${t?.key ?? this.began}` }).done.catch(() => {});
    this.need.tell('A different explanation is on its way.');
  }
  private about<T>(op: 'overrule' | 'doubt', input: Record<string, unknown>, t: Told) { return this.need.outbox.post<T>(op, t.answerId ? { ...input, answer: t.answerId } : input, { key: `${t.key}:${op}:${this.need.now()}`, ...(t.answerId ? {} : { of: t.key }) }); }
  private say(sent: { done: Promise<{ did: Did }>; waits: Promise<void> }, say: string) {
    let told = false; const turn = () => { if (!told) { told = true; this.need.tell(say); } }; void sent.waits.then(turn);
    void sent.done.then(({ did }) => { this.need.changed(); if (!told) { told = true; this.need.tell(did.say, did); } void this.load(); }, (e: { message?: string; fix?: string }) => { told = true; this.need.tell([e.message, e.fix].filter(Boolean).join(' ')); });
  }

  // ── Learning something new ────────────────────────────────────────────────

  /** The guess was made, or skipped. Only the lesson follows. */
  teach(right: boolean | null = null): void { if (this.view.phase !== 'guess') return; this.guessedRight = right; this.set({ phase: 'lesson', question: null }); }
  /** “I know this”: ask, and teach only if they do not. */
  prove(): void { const { step, phase, missed } = this.view; if (step?.do !== 'learn' || !step.prove || missed || (phase !== 'guess' && phase !== 'lesson')) return; this.began = this.need.now(); this.away = 0; this.set({ phase: 'ask', question: step.prove, already: true, told: null, hint: null, help: 0 }); }
  /** The lesson is over. The picture stands there whole for a moment, then the first question arrives. */
  async taught(): Promise<void> {
    const { step, phase, missed } = this.view; if (phase !== 'lesson' || step?.do !== 'learn') return;
    const key = `${step.key}:${this.began}:taught`.slice(-80), { idea, topic } = step, turn = this.turn, done: Done = { key, idea: idea.id, outcome: 'taught', step, known: false };
    this.done.push(done); this.need.pack.did(done); const sent = this.need.outbox.post('learned', { idea: idea.id, took: this.took(), ...(step.lesson ? { lesson: step.lesson.id } : {}) }, { key });
    this.set({ phase: 'whole' }); this.skip = () => {};
    const fresh = Promise.race([sent.done.then(() => this.load(), () => false), sent.waits]), hurry = new Promise<void>((r) => { this.skip = r; });
    await Promise.race([Promise.all([sleep(800), Promise.race([fresh, sleep(1600)])]), hurry]);
    if (turn !== this.turn || !this.is('whole')) return; this.need.changed();
    const planned = this.plan.find((s) => s.do === 'ask' && s.idea.id === idea.id), own = missed ? step.prove : this.guessedRight === false ? step.guess : (step.prove ?? step.guess);
    // The same choice again, a minute after getting it right, asks nothing.
    const stale = planned?.do === 'ask' && this.guessedRight && planned.question.id === step.guess?.id && step.prove;
    if (planned && !stale) this.go(planned); else if (own) this.go({ do: 'ask', key: `${step.key}:first`, because: 'new', idea, topic, question: own, recall: null }); else this.next(true);
  }
  private skip: () => void = () => {};
  /** Do not make someone wait for a picture they have seen. */
  hurry(): void { this.skip(); }

  // ── The end ───────────────────────────────────────────────────────────────

  /** One more thing, because they asked for it. When it is not in the topic they opened by name, the rest of the library is open to them again. */
  async carryOn(o: Offer): Promise<void> {
    if (this.view.phase !== 'end') return; this.set({ phase: 'opening', problem: null }); if (o.topic?.id !== this.asked.topic) this.asked = {};
    try { if (o.do === 'start' && o.topic) { await this.need.call('set_topic', { id: o.topic.id, state: 'learning' }); this.need.changed(); } else this.extra = { on: o.do !== 'rest', idea: o.idea?.id, only: null }; this.done = this.done.filter((d) => !d.known); } catch (e) { const p = e as { message?: string; fix?: string }; this.need.tell([p.message, p.fix].filter(Boolean).join(' ')); }
    if (!(await this.load()) && this.is('opening')) this.finish();
  }

  /** Coming back from another page to the same question. If it was put away meanwhile, go on to the next. */
  async resume(): Promise<void> {
    this.show(); const step = this.view.step; if (!(await this.load()) || this.view.phase !== 'ask' || this.view.step !== step || !step || step.key.includes('~') || step.key.endsWith(':first')) return;
    if (!this.plan.some((s) => s.idea.id === step.idea.id)) this.next(true);
  }
  /** Time away from the screen is not time spent thinking. */
  hide(): void { this.hiddenAt = this.need.now(); }
  show(): void { if (this.hiddenAt) this.away += this.need.now() - this.hiddenAt; this.hiddenAt = 0; }
}
