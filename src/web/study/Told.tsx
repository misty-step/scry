import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { useLocation } from 'wouter';
import { plain } from '../../shared/judge';
import { until } from '../../shared/memory';
import { bare } from '../../shared/rich';
import type { Question, Step } from '../../shared/types';
import { openFeedback } from '../account/Feedback';
import { Grains } from '../grains/Picture';
import { tz } from '../lib/api';
import { useGet } from '../lib/data';
import { useMode } from '../lib/look';
import { useOnline } from '../lib/offline';
import { Lesson } from '../lesson/Lesson';
import { Ask } from '../talk/Ask';
import { Button, IconButton } from '../ui/Button';
import { Menu, type MenuItem } from '../ui/Menu';
import { Rich } from '../ui/Rich';
import { Sheet } from '../ui/Sheet';
import { toast } from '../ui/Toast';
import { useKeys } from './keys';
import { howOf, Verdict } from './Mark';
import type { Sitting, Told, View } from './sitting';
import s from './study.module.css';
import { rest } from './touch';

const SPOKEN = { right: 'Right.', close: 'Close.', miss: 'Not yet.' }, HAD = { yes: ', you had this', wrong: ', you had this wrong', no: ', missing' };

/** How far off they were is shown where it happened, on the map or the scale. The sentence is free to say why. */
const ON_THE_SCALE = new Set(['place', 'estimate']);
/** What they said, when it is worth seeing beside the answer. */
const saidOf = ({ reply, judged }: Told, q: Question) => (judged.outcome === 'right' || judged.by === 'you' || ON_THE_SCALE.has(q.body.kind) || ['gave_up', 'drawn'].includes(reply.how) || same(reply.text, q.answer) ? '' : reply.text.trim());
const same = (a: string, b: string) => plain(a) === plain(b);

/** What a screen reader says the moment it is answered. The rest stays on the screen, to be read when they like. */
export const outLoud = ({ judged }: Told, q: Question) => `${howOf(judged) === 'waiting' ? 'Saved. The answer:' : SPOKEN[judged.outcome]} ${bare(q.answer)}`;

/** How it went, what was asked and said small, the answer large, the parts had and missed, one sentence of why. */
export function After({ told, q, step }: { told: Told; q: Question; step: Step }) {
  const { judged } = told, mode = useMode(), said = saidOf(told, q), waiting = judged.by === 'waiting', parts = waiting ? [] : judged.parts.length > 1 || (judged.outcome !== 'right' && judged.parts.some((p) => p.says.trim() !== q.answer.trim())) ? judged.parts : [];
  return <section className={`${s.words} ${s.come}`}>
    <Verdict judged={judged} />
    <div className={s.asked}><p><Rich text={q.prompt} /></p>{said && <p className={s.said}>You said “{said.replace(/[.\s]+$/, '')}”</p>}</div>
    <h1 className={s.answer} data-short={q.answer.length < 20 ? 'very' : q.answer.length < 60 || undefined}>{told.reply.drawing && <span className={s.drawn} data-mode={mode}><img src={told.reply.drawing} alt="Your drawing" /></span>}<Rich text={q.answer} /></h1>
    {parts.length > 0 && ['recall', 'draw'].includes(q.body.kind) && <ul className={s.parts}>{parts.map((p) => <li key={p.says} data-got={p.got}><i className={s.dot} data-hollow={p.got !== 'yes' || undefined} /><Rich text={p.says} /><span className="sr">{HAD[p.got]}</span></li>)}</ul>}
    <Why told={told} q={q} ink={step.topic.ink} />
  </section>;
}

/** One sentence. The better one, built on what they said, takes its place a moment later without moving anything. */
export function Why({ told, q, ink, below }: { told: Told; q: Question; ink?: Step['topic']['ink']; /** It comes under a question that has to make room for it. */ below?: boolean }) {
  const { judged, remark } = told, kept = useRef(false), plain = judged.by === 'waiting' || ON_THE_SCALE.has(q.body.kind) ? q.why : judged.note || q.why, room = (kept.current ||= remark !== null);
  if (!plain && !room) return null;
  return <div className={s.why} data-room={room || undefined} aria-live="polite">
    <p key={remark ? 'said' : 'plain'} className={`${s.note} ${below && !remark ? s.soon : s.come}`}><Rich text={remark?.note ?? plain} /></p>
    {remark?.like && <figure className={`${s.like} ${s.come}`}><Grains of={remark.like} ink={ink} size={60} /><figcaption className="sr">{remark.like.title}</figcaption></figure>}
  </div>;
}

/** Ask, Next, and everything that can be said about how this went. */
export function Go({ it, v, told, q, step }: { it: Sitting; v: View; told: Told; q: Question; step: Step }) {
  const { judged, result } = told, [asking, setAsking] = useState(false), [reading, setReading] = useState(false), next = useRef<HTMLButtonElement>(null), [, go] = useLocation(), online = useOnline(), waiting = judged.by === 'waiting';
  useEffect(() => { rest(next.current); }, []);
  // Next is where Done was, so a finger that taps twice must not skip what it just answered.
  const came = useRef(performance.now()), on = () => it.next(), tapped = (e: MouseEvent) => { if (!e.detail || performance.now() - came.current > 320) on(); }; useKeys({ Enter: on, ' ': on, ArrowRight: on });
  const wider = step.do === 'ask' && !!step.gaps && judged.outcome === 'right', when = waiting ? (online ? 'Still being read' : 'Will be read when you’re back online') : wider ? 'Once more, with more of it hidden' : !result ? '' : judged.outcome === 'miss' && result.again ? (v.ahead.length ? 'Again in a few minutes' : 'Again right away') : `Back ${until(result.due, result.at, tz)}`, wrong = !waiting && judged.outcome !== 'right';
  const said = [q.prompt, told.reply.text && `I said: ${told.reply.text}`].filter(Boolean).join(' ');
  const more: (MenuItem | false)[] = [
    wrong && { label: 'I was right', icon: 'check', run: () => it.overrule('right') },
    !waiting && { label: 'Bad question', icon: 'undo', run: () => it.bad() },
    { label: 'I don’t get this', icon: 'add', run: () => it.explain(said) },
    { label: 'Read the lesson', icon: 'play', run: () => setReading(true) },
    { label: 'Edit', icon: 'settings', apart: true, run: () => go(`/idea/${step.idea.id}`) },
    { label: 'Put away', icon: 'down', run: () => it.putAway() },
    { label: 'Copy ID', icon: 'copy', run: () => { void navigator.clipboard.writeText(q.id).then(() => toast({ say: `Copied ${q.id}` }), () => toast({ say: q.id })); } },
    { label: 'Tell us', icon: 'send', run: openFeedback },
  ];
  // The menu gives the focus back to its button. Once something was chosen there, Enter should go on, not open the menu again.
  const chose = useRef(false), onMore = () => { if (chose.current) { chose.current = false; rest(next.current); } };
  return <>
    <div className={s.main}><Button onClick={() => setAsking(true)}>Ask</Button><Button ref={next} look="main" wide onClick={tapped} onKeyDown={(e) => { if (e.repeat) e.preventDefault(); }}>Next</Button></div>
    <div className={s.rest}>
      <span className={s.back} aria-live="polite">{when}</span>
      <span className={s.together}>
        {!waiting && judged.outcome === 'miss' && told.reply.how !== 'gave_up' && <Button look="bare" size="small" onClick={() => { it.overrule('right'); rest(next.current); }}>I was right</Button>}
        <Menu side="top" items={more.map((i) => i && { ...i, run: () => { chose.current = true; i.run(); } })}><IconButton icon="more" label="More" onFocus={onMore} /></Menu>
      </span>
    </div>
    <Ask open={asking} onClose={() => setAsking(false)} about={{ topic: step.topic.id, idea: step.idea.id, question: q.id, ...(told.answerId ? { answer: told.answerId } : {}) }} />
    <Again open={reading} onClose={() => setReading(false)} step={step} />
  </>;
}

/** The lesson once more, over the question, and back to exactly where they were. */
function Again({ open, onClose, step }: { open: boolean; onClose(): void; step: Step }) {
  const { data } = useGet('idea', { id: step.idea.id }, { enabled: open }), drawn = data?.lessons.find((l) => l.purpose === 'teach' && l.body.kind === 'steps') ?? data?.lessons.find((l) => l.purpose === 'teach') ?? null;
  return <Sheet open={open} onClose={onClose} tall>{open && <Lesson key={drawn?.id ?? 'words'} lesson={drawn} idea={step.idea} ink={step.topic.ink} text={data?.text || step.idea.claim} onDone={onClose} done="Done" />}</Sheet>;
}
