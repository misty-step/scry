import { Fragment, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { useLocation } from 'wouter';
import type { IdeaCard, Ink, Me } from '../../shared/types';
import { Grains, Picture, preload } from '../grains/Picture';
import { call, now, Problem } from '../lib/api';
import { client, useGet } from '../lib/data';
import { isTouch, useMode } from '../lib/look';
import { outbox, pack } from '../lib/offline';
import { feel } from '../lib/sound';
import { share } from '../study/moment';
import { useKeys } from '../study/keys';
import { IconButton } from '../ui/Button';
import { Rich } from '../ui/Rich';
import { awake, type Awake } from './awake';
import { begins, count, numeral, question } from './by-ear';
import { PauseGlyph } from './glyphs';
import s from './hands-free.module.css';
import { speakerLevel, useSpeaker } from './speaker';
import { threadFor } from './thread';
import { Together, type Doing } from './together';
import { Walk, type WalkView } from './walk';

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** What the app has read may have changed with an answer. */
const changed = () => { for (const key of ['library', 'topic', 'idea', 'study']) void client.invalidateQueries({ queryKey: [key] }); };
function pace(by: number) {
  const me = client.getQueryData<Me>(['me', {}]); if (!me) return; const rate = Math.round(Math.max(0.6, Math.min(1.6, (me.prefs.rate || 1) + by * 0.15)) * 100) / 100;
  client.setQueryData<Me>(['me', {}], { ...me, prefs: { ...me.prefs, rate } }); void call('set_prefs', { rate }).catch(() => {});
}

/** Back sooner than this, it goes on by itself. Later they may be anywhere, and it waits to be asked. */
const SOON = 2 * 60_000;
/** A pause this long is not a pause any more: the screen may go dark. */
const LONG = 10 * 60_000;
/** One walk on this device: the conversation, the microphone and the voice, the screen that has to stay on, and what may interrupt it. */
class Session {
  readonly together: Together; readonly walk: Walk; doing: Doing = 'idle'; problem: { message: string; fix: string } | null = null;
  private on: Awake | null = null; private dims = false; private began = false; private left = false; private away = 0; private long?: ReturnType<typeof setTimeout>; private watchers = new Set<() => void>(); private version = 0;
  constructor() {
    this.together = new Together({ doing: (d) => { this.doing = d; this.on?.playing(d !== 'paused'); clearTimeout(this.long); if (d === 'paused') this.long = setTimeout(() => this.sleep(), LONG); this.tell(); }, taken: () => this.interrupted() });
    this.walk = new Walk({
      hands: this.together, now, call: (name, input) => call(name, input, { signal: AbortSignal.timeout(12_000) }), outbox, pack, changed, pace, feel, pause: () => this.together.pause(), offline: () => !navigator.onLine,
      // The microphone is let go meanwhile. Going on by hand looks for the connection at once.
      online: async () => { while (!this.left) { await Promise.race([this.together.pause(), new Promise((r) => addEventListener('online', r, { once: true })), sleep(4000)]); if (navigator.onLine) try { await call('me', {}, { signal: AbortSignal.timeout(5000) }); return await this.goOn(); } catch { /* not yet */ } } },
      ask: async (say, about, speak) => {
        const t = threadFor(about), heard = this.together.interrupted; let spoken: Promise<unknown> = Promise.resolve();
        await t.send({ say, about, spoken: true, /* A question is waiting for them, so nothing is added to the library now. */ talk: !!about.question && !about.answer, aside: `${heard ? `They were listening to this sentence: “${heard}” ` : ''}They cannot see anything. Answer in two or three short sentences, to be heard.` }, (reply) => (spoken = speak(reply).then((enough) => { if (enough) t.stop(); })));
        await t.settled(); await spoken; t.open = false;
      },
    });
    this.walk.subscribe(() => { const { step } = this.walk.view; if (step) this.on?.about(step.topic.title); this.tell(); });
  }
  watch = (f: () => void) => { this.watchers.add(f); return () => { this.watchers.delete(f); }; };
  state = () => this.version;
  private tell() { this.version++; for (const f of this.watchers) f(); }
  get starting() { return this.began && this.walk.view.phase === 'ready'; }

  private wake() { this.on ??= awake({ play: () => void this.goOn(), pause: () => void this.together.pause(), next: () => this.together.hears('skip'), again: () => this.together.hears('repeat'), stop: () => this.stop() }, () => { this.dims = true; }); }
  private sleep() { clearTimeout(this.long); this.on?.end(); this.on = null; }
  /** From a tap: that is what lets a phone make sound and open its microphone. */
  async start() {
    if (this.began) return; this.began = true; this.problem = null; this.wake(); this.tell();
    try { await this.together.open(); } catch (e) { this.began = false; this.sleep(); this.fail(e); return; }
    await this.walk.begin(this.dims ? 'This device turns its screen off by itself. When it does, I can’t hear you.' : ''); if (!this.left) { this.rest(); this.tell(); }
  }
  /** The microphone and the screen are let go. */
  private rest() { this.together.close(); this.sleep(); }
  private fail(e: unknown) { this.problem = e instanceof Problem ? { message: e.message, fix: e.fix } : { message: 'The microphone could not be opened.', fix: 'Try again.' }; this.tell(); }
  pause() { this.away = 0; void this.together.pause(); }
  async goOn() { this.away = 0; if (this.doing !== 'paused' || this.left) return; this.problem = null; this.wake(); try { await this.together.resume(); } catch (e) { this.fail(e); } }
  /** A call, another app, a locked phone. Wait, and take up where it was when they are back. */
  private interrupted() { if (!this.began || this.left || this.doing === 'paused' || this.walk.view.phase === 'over') return; void this.together.pause(); this.away = Date.now(); }
  hidden() { if (isTouch()) this.interrupted(); }
  async back() { if (document.hidden || Date.now() - this.away > SOON) return; await sleep(400); if (this.away && !document.hidden) try { await this.together.resume(); this.away = 0; } catch { /* the big button does it */ } }
  /** Say what was kept, and end. */
  stop() { void this.goOn().then(() => this.together.hears('stop')); }
  leave() { this.left = true; this.walk.leave(); this.rest(); }
}

/** Scry speaks, listens and judges, for a walk or a drive. */
export function HandsFree() {
  const [round, again] = useState(0); return <Round key={round} again={() => again(round + 1)} />;
}

function Round({ again }: { again(): void }) {
  const [it] = useState(() => new Session()), [, go] = useLocation(), mode = useMode(), { now: saying } = useSpeaker(); useSyncExternalStore(it.watch, it.state);
  const v = it.walk.view, { phase, step } = v, slot = useRef<HTMLDivElement>(null), doing = it.doing;
  useEffect(() => { void it.walk.open(); const seen = () => { if (document.hidden) it.hidden(); else void it.back(); }, back = () => { void it.back(); if (it.walk.view.phase === 'opening' && it.walk.view.problem) void it.walk.open(); }; document.addEventListener('visibilitychange', seen); addEventListener('focus', back); addEventListener('online', back); return () => { document.removeEventListener('visibilitychange', seen); removeEventListener('focus', back); removeEventListener('online', back); it.leave(); }; }, [it]);
  useEffect(() => { preload(v.ahead.map((a) => a.idea), mode); }, [v.ahead, mode]);

  const act = phase === 'ready' ? (v.ready ? () => void it.start() : () => go(v.screen ? '/' : '/library')) : phase === 'over' ? () => (v.ended === 'done' ? go('/library') : v.ended === 'spent' ? go('/') : again()) : phase === 'opening' ? (v.problem ? () => void it.walk.open() : undefined) : doing === 'paused' ? () => void it.goOn() : () => { if (!it.together.done()) it.pause(); };
  useKeys({ Enter: act, ' ': act, Escape: () => (['opening', 'ready', 'over'].includes(phase) || it.problem ? go('/library') : it.stop()) });
  // One kept idea stands there large and alive. Several stand together.
  const one = phase === 'over' && v.kept.length === 1 ? it.walk.met.get(v.kept[0]!) : undefined, many = phase === 'over' && v.kept.length > 0 && !one;
  // A picture is an answer. Until there is one, it stays dust.
  const hold = one || (step && (phase === 'teaching' || phase === 'talking')) ? 1 : v.judged && (phase === 'told' || phase === 'over') ? share(v.judged, step) : v.hint ? 0.13 : 0;
  return <main className={s.walk} data-ink={step?.topic.ink} data-doing={doing} data-phase={phase}>
    <div className={s.stage}><Picture of={many ? null : (one?.idea ?? step?.idea ?? v.ahead[0]?.idea ?? null)} ink={(one ?? step)?.topic.ink} hold={hold} judging={phase === 'judging' || doing === 'reading'} focus={v.focus} slot={slot} alt={(one ?? step)?.idea.alt || (one ?? step)?.idea.title} level={speakerLevel} /></div>
    <IconButton className={s.close} icon="close" label="Close" onClick={() => go('/library')} />
    <div ref={slot} className={s.slot}>{many && <Kept ids={v.kept} it={it} room={slot} />}</div>
    <Words v={v} it={it} saying={saying} />
    <Control v={v} doing={doing} act={act} busy={it.starting} failed={!!it.problem} />
  </main>;
}

/** What is being said right now, by either of them, large enough to read from arm's length. */
function Words({ v, it, saying }: { v: WalkView; it: Session; saying: string | null }) {
  const { phase, question: q, step } = v, last = useRef({ line: '', of: '', saying: '' }), of = `${phase}${step?.key}`;
  if (last.current.of !== of || last.current.line !== v.line) last.current = { of, line: v.line, saying: v.line }; if (saying) last.current.saying = saying;
  const problem = it.problem ?? v.problem; if (problem) return <Big text={problem.message} small={problem.fix === 'Try again.' ? '' : problem.fix} />;
  if (phase === 'opening') return <section className={s.words} />;
  const rest = v.screen ? `${begins(numeral(v.screen))} ${v.ready || phase === 'over' ? 'more ' : ''}${v.screen === 1 ? 'needs' : 'need'} the screen.` : '';
  if (phase === 'ready') return <Big text={v.ready ? `${begins(count(v.ready, 'idea'))} to go over` : 'Nothing to ask by ear right now'} small={!v.ready ? rest : isTouch() ? 'Leave the screen on. Scry can’t hear you when it’s off.' : ''}>{v.ready > 0 && <p className={s.can}>You can say {CAN.map((c, i) => <Fragment key={c}>{i === CAN.length - 1 ? ' or ' : i ? ', ' : ''}<q>{c}</q></Fragment>)}.</p>}</Big>;
  if (phase === 'over') return <Big text={v.kept.length ? `You kept ${count(v.kept.length, 'idea')} today` : 'That’s all for now'} small={v.ended === 'done' ? rest : ''} />;
  if (phase === 'judging') return <Big text={`“${v.said.replace(/[.\s]+$/, '')}”`} />;
  if (phase !== 'asking' || !q || !step) return <Big text={last.current.saying} />;
  // A line of a text is asked for with the line before it, which is what brings it back.
  const { body } = q, before = body.kind === 'recite' ? body.before.split('\n').slice(-2).join(' ') : '', options = body.kind === 'choose' ? v.order.map((i) => body.options[i]!.text) : [], on = (o: string) => !!saying?.includes(o.slice(0, 40));
  const all = [before || q.prompt, before ? q.prompt : body.kind === 'recite' ? step.topic.title : ''] as const, extra = saying && ![...all, ...question(q, step)].some((l) => typeof l === 'string' && l.includes(saying)) ? saying : v.hint;
  return <Big text={all[0]} small={extra || all[1]}>{options.length > 0 && <ol className={s.options}>{options.map((o, i) => <li key={i} data-now={on(o) || undefined}><b>{i + 1}</b><span><Rich text={o} noLinks /></span></li>)}</ol>}</Big>;
}
const CAN = ['hint', 'repeat', 'slower', 'skip', 'I was right', 'pause', 'stop'];
const Big = ({ text, small, children }: { text: string; small?: string; children?: React.ReactNode }) => <section className={s.words} aria-live="off"><h1 className={s.big} data-long={text.length > 170 ? '3' : text.length > 95 ? '2' : text.length > 48 ? '1' : undefined}>{text}</h1>{small && <p className={s.small}>{small}</p>}{children}</section>;

/** What was kept today, each as its picture. */
function Kept({ ids, it, room }: { ids: string[]; it: Session; room: RefObject<HTMLDivElement | null> }) {
  const { data: lib } = useGet('library', { brief: true }), [box, setBox] = useState({ w: 0, h: 0 }), all = new Map<string, { idea: IdeaCard; ink: Ink }>(lib?.topics.flatMap((t) => t.ideas.map((idea) => [idea.id, { idea, ink: t.ink }] as const)));
  for (const [id, { idea, topic }] of it.walk.met) all.set(id, { idea, ink: topic.ink });
  useLayoutEffect(() => { const el = room.current!, see = () => setBox({ w: el.clientWidth, h: el.clientHeight }), watch = new ResizeObserver(see); see(); watch.observe(el); return () => watch.disconnect(); }, [room]);
  const few = ids.flatMap((id) => all.get(id) ?? []).slice(-24), GAP = 14, most = box.w > 480 ? 210 : 150, side = (across: number) => Math.min(most, Math.min((box.w + GAP) / across, (box.h + GAP) / Math.ceil(few.length / across)) - GAP);
  const across = [1, 2, 3, 4, 5, 6].reduce((best, n) => (n <= few.length && side(n) >= side(best) ? n : best), 1), fits = Math.floor(Math.max(40, side(across)));
  // A small picture of exactly 300 device pixels keeps the height a canvas is born with, and is cut off.
  const size = Math.round(fits * Math.min(devicePixelRatio || 1, 3)) === 300 ? fits - 1 : fits;
  return box.w > 0 && <ul className={s.kept} style={{ gap: GAP, width: across * (size + GAP) - GAP }}>{few.map(({ idea, ink }, i) => <li key={idea.id} data-ink={ink} style={{ animationDelay: `${Math.min(i, 8) * 40}ms` }}><Grains of={idea} ink={ink} size={size} /><span className="sr">{idea.title}</span></li>)}</ul>;
}

const TALL = [0.42, 0.74, 1, 0.82, 0.5];
/** One big control. Dark means it is their turn. */
function Control({ v: { phase, ended, ready, screen, problem }, doing, act, busy, failed }: { v: WalkView; doing: Doing; act?: () => void; busy: boolean; failed: boolean }) {
  const bars = useRef<HTMLSpanElement>(null), listening = doing === 'listening';
  useEffect(() => {
    const all = bars.current?.children; if (!listening || !all) return; let frame = 0, v = 0, was = performance.now();
    const draw = (t: number) => { const heard = speakerLevel.current; v += (heard - v) * Math.min(1, (t - was) / (heard > v ? 40 : 170)); was = t; TALL.forEach((tall, i) => { (all[i] as HTMLElement).style.transform = `scaleY(${0.17 + (1 - v) * 0.035 * Math.sin(t / 420 - i * 0.7) + v * tall * (0.72 + 0.1 * Math.sin(t / 95 + i * 1.7))})`; }); frame = requestAnimationFrame(draw); };
    frame = requestAnimationFrame(draw); return () => cancelAnimationFrame(frame);
  }, [listening]);
  const say = phase === 'opening' ? (act ? 'Try again' : 'Start') : phase === 'ready' ? (failed ? 'Try again' : ready ? 'Start' : screen ? 'Study' : 'Done') : phase === 'over' ? (ended === 'done' ? 'Done' : ended === 'spent' ? 'Study' : 'Go on') : doing === 'paused' ? 'Go on' : listening ? 'Listening' : 'Pause';
  return <button type="button" className={s.control} data-turn={listening || undefined} data-main={(!listening && say !== 'Pause') || undefined} disabled={!act || busy} aria-busy={busy} onClick={act} aria-label={say}>
    {listening ? <span ref={bars} className={s.bars} aria-hidden>{TALL.map((_, i) => <i key={i} />)}</span> : say === 'Pause' ? <PauseGlyph size={44} /> : say}
  </button>;
}
