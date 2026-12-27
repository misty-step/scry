import { useEffect, useRef, useState, type ComponentType, type RefObject } from 'react';
import type { Question, QuestionKind, Step } from '../../shared/types';
import { isTouch } from '../lib/look';
import { useMe } from '../lib/data';
import { prepare, useSpeaker } from '../talk/speaker';
import { Button } from '../ui/Button';
import { Rich } from '../ui/Rich';
import { Choose } from './answers/Choose';
import { Draw } from './answers/Draw';
import { Estimate } from './answers/Estimate';
import type { Kind } from './answers/kind';
import { Order } from './answers/Order';
import { Place } from './answers/Place';
import { Recall } from './answers/Recall';
import { Recite } from './answers/Recite';
import { Spell } from './answers/Spell';
import { orderOf } from './answers/rows';
import { useFit, useSlide } from './fit';
import { rest } from './touch';
import { Verdict } from './Mark';
import { Photo, Sound } from './Media';
import type { Sitting, View } from './sitting';
import s from './study.module.css';
import { After, Go, outLoud, Why } from './Told';

const KINDS: { [K in QuestionKind]: ComponentType<Kind<K>> } = { recall: Recall, choose: Choose, order: Order, place: Place, recite: Recite, spell: Spell, estimate: Estimate, draw: Draw };
/** Answered where it was asked: the question and its options stay put, and the right answer is marked among them. */
const IN_PLACE = new Set<QuestionKind>(['choose', 'order', 'recite', 'spell']);
/** The text or the word is what is looked at, so what is asked about it is said quietly. */
const QUIET = new Set<QuestionKind>(['recite', 'spell']);

/** One question, from the moment it is asked until they go on. */
export function Asking({ it, v, q, step, main, slot, level }: { it: Sitting; v: View; q: Question; step: Step; main: HTMLElement; slot: RefObject<HTMLElement | null>; level: RefObject<number> }) {
  const { told, phase, hint } = v, inPlace = IN_PLACE.has(q.body.kind), head = useRef<HTMLHeadingElement>(null), said = useRef<HTMLParagraphElement>(null), [aside, setAside] = useState<HTMLElement | null>(null), stays = !told || inPlace;
  const what = [told ? 'told' : 'ask', told?.judged.outcome, told?.judged.by === 'waiting', hint === null ? '' : `hint ${hint.length}`, told?.remark === null ? '' : 'remark'].join();
  const begun = useRef(what), same = stays && begun.current !== what; useFit(main, slot, what, same); useSlide(head, what);
  // Where nothing is typed, whoever listens or uses the keyboard starts at the question.
  useEffect(() => { if (!told && (isTouch() || !['recall', 'recite', 'spell', 'estimate'].includes(q.body.kind))) rest(head.current); }, [q.id]);
  useReadAloud(q, step, phase, v.ahead[0]); useBox(main, !told, hint !== null, said);
  const Part = KINDS[q.body.kind] as ComponentType<Kind<QuestionKind>>, busy = phase === 'judging';
  const line = phase === 'guess' ? 'New to you. Take a guess.' : hint || null;
  const verdict = told && <Verdict judged={told.judged} hinted={hint !== null} />;
  return <>
    {stays ? <section className={s.words}>
      {verdict}
      <h1 ref={head} tabIndex={-1} className={`${QUIET.has(q.body.kind) ? s.lead : s.question} ${s.come}`} data-long={q.prompt.length > 170 ? 'very' : q.prompt.length > 100 || undefined}><Rich text={q.prompt} /></h1>
      {!told && q.media?.kind === 'audio' && <Sound src={q.media.src} alt={q.media.alt} />}
      {told ? <Why told={told} q={q} below /> : (line !== null || hint !== null) && <p ref={said} tabIndex={-1} className={`${s.note} ${phase === 'guess' ? '' : s.soon}`} data-wait={hint === '' || undefined} aria-live={hint === null ? undefined : 'polite'}><Rich text={line ?? ' '} noLinks /></p>}
    </section> : <After told={told!} q={q} step={step} verdict={verdict} />}
    {q.media?.kind === 'image' && <Photo src={q.media.src} alt={q.media.alt} slot={slot} what={what} />}
    <Part q={q} body={q.body} it={it} v={v} told={told} level={level} about={`${step.topic.title}. ${q.prompt}`} slot={slot} aside={aside} />
    {told ? <Go it={it} v={v} told={told} q={q} step={step} /> : <div className={s.rest}>
      {phase === 'guess' ? <span className={s.together}>{step.do === 'learn' && step.prove && <Button look="bare" size="small" onClick={() => it.prove()}>I know this</Button>}<Button look="bare" size="small" onClick={() => it.teach()}>Teach me</Button></span>
        : <span className={s.together}><Button look="bare" size="small" disabled={busy} onClick={() => it.answer({ how: 'gave_up' })}>I don’t know</Button>{q.body.kind !== 'choose' && hint === null && <Button look="bare" size="small" disabled={busy} onClick={() => void it.hint()}>Hint</Button>}</span>}
      <span ref={setAside} className={s.together} />
    </div>}
    {/* A screen reader only reads out what changes in a place it knew before, so this one is always here. */}
    <p className="sr" role="status">{busy ? 'Reading your answer' : told ? outLoud(told, q, hint !== null) : ''}</p>
  </>;
}

/** On a desktop whatever is typed lands in the box, though a click on the picture or a hint took the cursor out of it. */
function useBox(main: HTMLElement, open: boolean, hinted: boolean, said: RefObject<HTMLElement | null>) {
  const box = () => { const all = isTouch() ? [] : [...main.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('textarea, input')]; return all.find((b) => !b.value) ?? all[0]; }, there = useRef(hinted);
  // The word Hint is gone once it was pressed, and the focus with it.
  useEffect(() => { if (hinted && !there.current && open) (box() ?? said.current)?.focus({ preventScroll: true }); there.current = hinted; }, [hinted]);
  useEffect(() => {
    if (!open) return;
    const on = (e: KeyboardEvent) => { if (e.key.length === 1 && e.key !== ' ' && !e.defaultPrevented && !e.metaKey && !e.ctrlKey && !e.altKey && !(e.target as Element).closest?.('input,textarea,[role=dialog],[role=menu]')) box()?.focus({ preventScroll: true }); };
    addEventListener('keydown', on); return () => removeEventListener('keydown', on);
  }, [open, main]);
}

/** What is read aloud for a question: what is asked, then what there is to choose from or to put in order, as it stands on the screen. */
function spoken(q: Question, step: Step): string {
  const { body } = q, list = body.kind === 'choose' ? body.options.map((o) => o.text) : body.kind === 'order' ? body.items : [];
  return [q.prompt, body.kind === 'recite' ? body.before : '', ...orderOf(list.length, q, step).map((i) => `${list[i]!.replace(/[.\s]+$/, '')}.`)].filter(Boolean).join('\n');
}
/** With reading aloud switched on, the question is spoken when it appears, and stops being spoken once it is answered. */
function useReadAloud(q: Question, step: Step, phase: View['phase'], ahead: Step | undefined) {
  const on = useMe().data?.prefs.readAloud ?? false, speaker = useSpeaker(), latest = useRef(speaker); latest.current = speaker; const waiting = phase === 'ask' || phase === 'guess';
  useEffect(() => {
    if (!on || !waiting) return;
    void latest.current.say(spoken(q, step)).catch(() => {});
    return () => latest.current.stop();
  }, [on, waiting, q, step.key]);
  // The next one has its voice ready before it is there.
  const next = ahead?.do === 'ask' ? ahead.question : ahead?.guess; useEffect(() => { if (on && !waiting && next) prepare(spoken(next, ahead!)); }, [on, waiting, next?.id]);
}
