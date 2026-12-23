import { Dialog } from '@base-ui/react/dialog';
import { useState } from 'react';
import { useLocation } from 'wouter';
import type { IdeaFull, Lesson as LessonData } from '../../shared/types';
import { useDo } from '../lib/data';
import { Lesson, LessonStill } from '../lesson/Lesson';
import { Button, IconButton } from '../ui/Button';
import { Icon } from '../ui/Icon';
import s from './lessons.module.css';

const minutes = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
const named = (l: LessonData, first: boolean) => (l.body.kind === 'play' ? 'Try it yourself' : l.body.kind === 'clip' ? `Watch from ${minutes(l.body.from)}` : first ? 'Play the lesson' : 'Another way to see it');
export const isDrawn = (l: LessonData) => l.body.kind === 'steps' && l.body.steps.some((x) => x.svg || x.scene);

/** Its lessons, each as its last drawing. One that is tapped plays over the whole screen. */
export function Lessons({ i }: { i: IdeaFull }) {
  const [playing, play] = useState<LessonData | null>(null), all = [...i.lessons].sort((a, b) => Number(isDrawn(b)) - Number(isDrawn(a)) || Number(a.purpose === 'help') - Number(b.purpose === 'help')), drawn = all.filter(isDrawn), rest = all.filter((l) => !isDrawn(l) && l.body.kind !== 'steps');
  if (!drawn.length && !rest.length) return null;
  return <section className={s.lessons} aria-label="Lessons">
    {drawn.length > 0 && <div className={s.plates} data-many={drawn.length > 1 || undefined}>{drawn.map((l, n) => <button key={l.id} type="button" className={s.plate} onClick={() => play(l)}><span className={s.still} aria-hidden><LessonStill lesson={l} ink={i.topicRef.ink} /></span><span className={s.name}><Icon name="play" />{named(l, n === 0)}</span></button>)}</div>}
    {rest.length > 0 && <div className={s.rest}>{rest.map((l) => <Button key={l.id} onClick={() => play(l)}>{named(l, true)}</Button>)}</div>}
    <Whole open={!!playing} onClose={() => play(null)} title={i.title}>{playing && <Lesson lesson={playing} idea={i} ink={i.topicRef.ink} text={i.text || i.claim} onDone={() => play(null)} done="Done" />}</Whole>
  </section>;
}

/** For an idea not learned yet: its lesson, and then straight on to the first question about it. */
export function LearnIt({ i }: { i: IdeaFull }) {
  const [, go] = useLocation(), [at, setAt] = useState(0), lesson = i.lessons.find((l) => l.purpose === 'teach' && isDrawn(l)) ?? i.lessons.find((l) => l.purpose === 'teach') ?? i.lessons[0] ?? null, learned = useDo('learned', { quiet: true, done: () => go(`/study/${i.topic}`) });
  return <><Button look="main" wide onClick={() => setAt(performance.now())}>Learn it</Button>
    <Whole open={at > 0} onClose={() => setAt(0)} title={i.title}>{at > 0 && <Lesson lesson={lesson} idea={i} ink={i.topicRef.ink} text={i.text || i.claim} onDone={() => { if (!learned.isPending) learned.mutate({ idea: i.id, took: Math.min(3_600_000, Math.round(performance.now() - at)), ...(lesson ? { lesson: lesson.id } : {}) }); }} />}</Whole></>;
}

/** A lesson over the whole screen, and back to exactly where it was opened. */
export function Whole({ open, onClose, title, children }: { open: boolean; onClose(): void; title: string; children: React.ReactNode }) {
  return <Dialog.Root open={open} onOpenChange={(o) => { if (!o) onClose(); }}><Dialog.Portal><Dialog.Popup className={s.whole}>
    <Dialog.Title className="sr">{title}</Dialog.Title>{children}
    <Dialog.Close render={<IconButton icon="close" label="Close" className={s.close} />} />
  </Dialog.Popup></Dialog.Portal></Dialog.Root>;
}
