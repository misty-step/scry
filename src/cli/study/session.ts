/** A session: what to ask next, sending what was said, and everything that can be said about how it went. How it looks is the stage's business. */
import type { Ink } from '../../shared/ink.ts';
import { until } from '../../shared/memory.ts';
import type { IdeaFull, Lesson, Result, Step, Study, Today, TopicRef } from '../../shared/types.ts';
import { answered, bytes, type Api } from '../api.ts';
import { Trouble } from '../trouble.ts';
import type { Pictured, Pictures } from './pictures.ts';
import { askable, put, typed, type Given, type Put } from './put.ts';
import type { Told } from './told.ts';

export interface Asked { put: Put; ink: Ink; hint: string; draft: string; /** Why it is asked once more */ note: string; /** The first of the session */ first: boolean }
export type Heard = { hint: true; draft: string } | { typed: string; took: number } | { given: Given; took: number };
export interface Learn { idea: Pictured; title: string; says: string[]; ink: Ink; /** They may say that they know it already. */ known: boolean; /** Why it is taught after all */ note: string }
export interface Taught { do: 'learned' | 'known'; took: number }
export interface End { heading: string; notes: string[]; kept: { idea: Pictured; ink: Ink }[]; offer: string | null }
export type Act = 'next' | 'right' | 'bad' | 'ask' | 'lesson' | 'stop';
export interface Stage {
  /** Someone is there, and can be asked to try again. */ readonly person: boolean;
  ask(it: Asked): Promise<Heard>; /** What was being typed when they left. */ readonly draft: string;
  wait<T>(work: Promise<T>): Promise<T>;
  tell(it: Told, idea: Pictured | null, again?: boolean): Promise<Act>;
  teach(it: Learn): Promise<Taught>;
  /** One line from them, under what is there. Null when they think better of it. */ line(ask: string): Promise<string | null>;
  stream(from: AsyncIterable<string>): Promise<void>; note(text: string): void;
  /** Whether to go on. */ enter(): Promise<boolean>;
  /** What was finished stays; the next thing goes below it. */ turn(): void;
  end(it: End): Promise<boolean>; close(): void;
}

/** Leaving on purpose, from a place where there is nothing left to finish. */
class Enough extends Error {}
type Ask = Extract<Step, { do: 'ask' }>;
type Teach = Extract<Step, { do: 'learn' }>;

export interface Sitting { /** One topic, or all of them */ topic?: string; more?: boolean; /** Begin with this question, with what was typed already */ open?: { question: string; draft: string }; /** Whether pictures can be drawn here */ drawn: boolean }
export interface Left { answered: number; kept: number; /** The question that was open when they left */ open: { question: string; draft: string } | null; done: boolean; left: number }

export class Session {
  private readonly api: Api; private readonly stage: Stage; private readonly pictures: Pictures; private readonly want: Sitting; private readonly seed = new Date().toDateString();
  private readonly skipped = new Set<string>(); private readonly met = new Map<string, { idea: Pictured; ink: Ink }>(); private readonly began = new Set<string>(); private count = 0; private open: Put | null = null; private today: Today | null = null; private more: boolean;
  constructor(api: Api, stage: Stage, pictures: Pictures, want: Sitting) { this.api = api; this.stage = stage; this.pictures = pictures; this.want = want; this.more = !!want.more; }

  private plan(n = 12, first?: string) { return this.api.call<Study>('study', { n, ...(this.want.topic ? { topic: this.want.topic } : {}), ...(this.more ? { more: true } : {}), ...(first ? { first } : {}) }); }
  private fits = (s: Step) => !this.skipped.has(s.idea.id) && (s.do === 'learn' || askable(put(s.question, this.seed), this.want.drawn));

  /** Until there is nothing left, or they have had enough. Whatever they were in the middle of is remembered by the caller. */
  async run(): Promise<Left> {
    const leave = (done: boolean): Left => ({ answered: this.count, kept: this.met.size, open: this.open && { question: this.open.id, draft: this.stage.draft }, done, left: this.today?.left ?? 0 });
    try {
      let study = await this.stage.wait(this.plan(12, this.want.open?.question)), draft = this.want.open?.draft ?? '';
      for (; ;) {
        this.today = study.today; let step = study.steps.find(this.fits); if (!step && study.steps.length >= 12) { study = await this.plan(40); step = study.steps.find(this.fits); }
        for (const s of study.steps) if (!this.fits(s)) this.skipped.add(s.idea.id);
        if (!step) { if (await this.end()) { study = await this.stage.wait(this.plan()); continue; } return leave(true); }
        const next = step.do === 'learn' ? await this.teach(step) : await this.ask(step, step.question.id === this.want.open?.question ? draft : ''); draft = '';
        this.stage.turn(); study = await next;
      }
    } catch (e) { if (e instanceof Enough) return leave(false); throw Object.assign(e as Error, { left: leave(false) }); }
  }

  // ── One question ───────────────────────────────────────────────────────────

  private async ask(step: Ask, draft: string): Promise<Promise<Study>> {
    const waiting = this.api.call<IdeaFull>('idea', { id: step.idea.id }).then((i) => { if (i.picture) void this.pictures.grains(i.picture); return i; }).catch(() => null);
    const it = await this.answer(put(step.question, this.seed), step, draft, false); return this.after(it, step, waiting);
  }
  /** Asks until there is an answer that can be judged, and has it judged. */
  private async answer(p: Put, step: Pick<Step, 'topic' | 'because'>, draft: string, already: boolean): Promise<Told> {
    let hint = '', note = '', help = 0; const ink = step.topic.ink; this.open = p;
    for (; ;) {
      const heard = await this.stage.ask({ put: p, ink, hint, draft, note, first: !this.count }); note = '';
      if ('hint' in heard) { draft = heard.draft; try { hint = (await this.stage.wait(this.api.call<{ hint: string }>('hint', { question: p.id, so_far: draft }))).hint; help = 1; } catch (e) { note = (e as Error).message; } continue; }
      const given = 'given' in heard ? heard.given : typed(p, heard.typed); if ('again' in given) { note = given.again; draft = 'typed' in heard ? heard.typed : ''; continue; }
      const input = { question: p.id, reply: given, took: Math.min(heard.took, 3_600_000), because: step.because, key: crypto.randomUUID(), ...(help ? { help } : {}), ...(already ? { already: true } : {}) };
      for (; ;) try { const result = await this.stage.wait(this.api.call<Result>('answer', input)); this.open = null; this.count++; return { result, put: p, said: given.text, gaveUp: given.how === 'gave_up', ink }; } catch (e) {
        // The answer is theirs already. A connection that breaks here must not cost them it.
        if (!(e instanceof Trouble) || e.exit !== 7 || !this.stage.person) throw e; this.stage.note(`${e.message}. Enter to send it again.`); if (!(await this.stage.enter())) throw new Enough();
      }
    }
  }
  /** Tells how it went, and does what they want about it. Meanwhile the next question is already on its way. */
  private async after(it: Told, step: Pick<Step, 'topic' | 'idea'>, before: Promise<IdeaFull | null>): Promise<Promise<Study>> {
    const { result: r } = it, about = { topic: step.topic.id, idea: r.idea, question: r.question, answer: r.id }, full = this.api.call<IdeaFull>('idea', { id: r.idea }).catch(() => null);
    // Looked up first: a question about it may be next again, and from then on it is kept back.
    let next = full.then(() => this.plan()), thread: string | undefined, again = false; next.catch(() => {});
    if (r.outcome !== 'right' && !it.gaveUp && r.by === 'model') it.later = this.api.call<{ note: string }>('remark', { answer: r.id }).then(({ note }) => { if (!it.overruled) it.remark = note; }).catch(() => {});
    if (['place', 'estimate'].includes(it.put.kind)) it.opened = (await full)?.questions.find((q) => q.id === r.question);
    // The letter that stands for an idea may be the answer, so it comes only now. A picture was on its way since the question was asked.
    const early = await before, idea = early?.picture ? early : (await full) ?? early;
    if (idea && r.outcome !== 'miss') this.met.set(idea.id, { idea, ink: it.ink });
    for (; ;) {
      const act = await this.stage.tell(it, idea, again); again = true;
      if (act === 'next') return next; if (act === 'stop') throw new Enough();
      if (act === 'right') { it.result = { ...(await this.api.call<Result>('overrule', { answer: r.id, outcome: 'right' })) }; it.overruled = true; delete it.remark; if (idea) this.met.set(idea.id, { idea, ink: it.ink }); next = this.plan(); next.catch(() => {}); continue; }
      if (act === 'bad') { const { did } = await this.api.call<{ did: { say: string } }>('doubt', { question: r.question, answer: r.id }); this.met.delete(r.idea); this.stage.note(`${did.say}. Enter to go on.`); next = this.plan(); next.catch(() => {}); if (await this.stage.enter()) return next; throw new Enough(); }
      if (act === 'lesson') { const i = await full; await this.stage.stream((async function* () { yield i ? saysOf(i.lessons.find((l) => l.purpose === 'teach') ?? null, i.text || i.claim).join('\n\n') : 'The lesson could not be opened.'; })()); }
      if (act === 'ask') { const say = await this.stage.line('Ask about this'); if (!say) continue; const talk = converse(this.api, { say, about, ...(thread ? { thread } : {}) }, (id) => { thread = id; }); await this.stage.stream(talk); }
    }
  }

  // ── One lesson ─────────────────────────────────────────────────────────────

  private async teach(step: Teach): Promise<Promise<Study>> {
    const { idea, topic } = step, says = saysOf(step.lesson, step.text || idea.claim); let known = step.because === 'new', note = '';
    if (idea.picture) void this.pictures.grains(idea.picture);
    for (; ;) {
      const how = await this.stage.teach({ idea, title: idea.title, says, ink: topic.ink, known, note }); note = '';
      if (how.do === 'known') {
        // Something harder instead of the lesson. Right means it is kept without teaching; anything else, and it is taught after all.
        const i = await this.api.call<IdeaFull>('idea', { id: idea.id }), hard = i.questions.map((q) => put(q, this.seed)).filter((q) => askable(q, this.want.drawn) && q.kind !== 'choose').sort((a, b) => Math.abs(a.rung - 4) - Math.abs(b.rung - 4))[0]; known = false;
        if (!hard) { note = 'There is no question about it yet, so here it is.'; continue; }
        this.stage.turn(); const it = await this.answer(hard, step, '', true), next = await this.after(it, step, Promise.resolve(i)); if (it.result.outcome !== 'miss') return next; this.stage.turn(); continue;
      }
      await this.api.call('learned', { idea: idea.id, took: Math.min(how.took, 3_600_000), ...(step.lesson ? { lesson: step.lesson.id } : {}) }); return this.plan();
    }
  }

  // ── The end ────────────────────────────────────────────────────────────────

  /** Nothing is owed. What was kept is there to see, and there is one more thing to do for whoever wants it. */
  private async end(): Promise<boolean> {
    const today = this.today!, kept = today.kept.length, o = today.offer, apart = this.skipped.size, notes: string[] = [];
    if (today.next) notes.push(`Next questions ${until(today.next, Date.now())}`);
    if (apart) notes.push(`${apart === 1 ? 'One more needs' : `${apart} more need`} the app, to draw, listen or point: ${new URL('study', this.api.url).href}`);
    if (o?.do === 'add') notes.push('Something new: scry add “what you want to know”');
    const does = !o || o.do === 'add' ? null : o.do === 'learn' && o.idea ? `learn “${o.idea.title}”` : o.do === 'start' && o.topic ? `start “${o.topic.title}”` : `go over ${o.count ?? 'a few'} more`;
    // One that was offered and could not be asked here would only be offered again.
    const offer = this.began.has(does ?? '') ? null : does; if (offer) this.began.add(offer);
    // What was kept before they left and came back belongs to the day too.
    const before = this.want.drawn ? await Promise.all(today.kept.filter((id) => !this.met.has(id)).slice(-6).map((id) => this.api.call<IdeaFull>('idea', { id }).then((idea) => ({ idea, ink: idea.topicRef.ink }), () => null))) : [];
    const go = await this.stage.end({ heading: kept ? `You kept ${kept === 1 ? 'one idea' : `${kept.toLocaleString('en-US')} ideas`} today.` : today.answered ? 'That is all for today.' : 'Nothing to go over right now.', notes, kept: [...before.filter((k) => k !== null), ...this.met.values()], offer });
    if (!go) return false; if (o?.topic?.id !== this.want.topic) this.want.topic = undefined;
    if (o?.do === 'start' && o.topic) await this.api.call('set_topic', { id: (o.topic as TopicRef).id, state: 'learning' }); else this.more = o?.do !== 'rest'; return true;
  }
}

/** A lesson as text: what each drawn step says, or the idea's own. */
function saysOf(lesson: Lesson | null, text: string): string[] {
  const steps = lesson?.body.kind === 'steps' ? lesson.body.steps.map((s) => s.say.trim()).filter(Boolean) : []; return steps.length ? steps : text.split(/\n{2,}/).map((s) => s.trim()).filter(Boolean);
}
/** What `ask` says back, bit by bit. */
export async function* converse(api: Api, asked: { say: string; about?: object; files?: string[]; thread?: string; /** An answer is wanted, not something new to learn. */ talk?: true }, thread: (id: string) => void, other?: (it: { doing?: string; did?: { event: number; say: string }; show?: { kind: string; id: string } }) => void): AsyncGenerator<string> {
  const r = await api.send('POST', 'api/v2/ask', JSON.stringify(asked), { 'content-type': 'application/json' }); if (r.statusCode !== 200) { answered(r, (await bytes(r)).toString('utf8'), !!api.token); return; }
  let left = ''; r.setEncoding('utf8');
  for await (const chunk of r) { left += chunk; const lines = left.split('\n'); left = lines.pop()!; for (const line of lines) { if (!line.trim()) continue; const it = JSON.parse(line); if (it.say) yield it.say as string; else if (it.thread) thread(it.thread as string); else if (it.problem) throw new Trouble(7, it.problem as string); else other?.(it); } }
}
