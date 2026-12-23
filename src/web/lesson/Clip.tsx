import { useRef, useState } from 'react';
import type { Lesson } from '../../shared/types';
import { Icon } from '../ui/Icon';
import { Rich } from '../ui/Rich';
import type { LessonProps } from './Lesson';
import s from './lesson.module.css';
import { Dock, Next, Sheet } from './parts';
import { sourceOf } from './source';

const clock = (n: number) => `${Math.floor(n / 60)}:${String(Math.floor(n % 60)).padStart(2, '0')}`;

/** The part of a video that explains this. Nothing is loaded from anywhere until it is asked for. */
export function Clip({ lesson, idea, ink, onDone, done = 'Next' }: LessonProps & { lesson: Lesson }) {
  const { url, from, to } = lesson.body.kind === 'clip' ? lesson.body : { url: '', from: 0, to: 0 }, it = sourceOf(url, from, to), [open, setOpen] = useState(false), film = useRef<HTMLVideoElement>(null), when = to > from ? `${clock(from)} to ${clock(to)}` : `From ${clock(from)}`;
  return <Sheet name={idea.title} ink={ink} keys={{ ArrowRight: onDone, Enter: onDone }}
    show={<div className={s.show}><div className={s.video}>
      {!open || !it ? <button type="button" className={s.start} disabled={!it} onClick={() => { if (it?.frame || it?.file) setOpen(true); else if (it) window.open(it.link, '_blank', 'noopener'); }} aria-label={`Play ${when}`}><Icon name="play" size={44} /><span>{when}</span></button>
        : it.frame ? <iframe src={it.frame} title={idea.title} allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" sandbox="allow-scripts allow-same-origin allow-popups" />
          // It stops where the part ends, once. Whoever presses play again wants to see more.
          : <video ref={film} src={it.file} controls autoPlay playsInline onTimeUpdate={() => { const f = film.current!; if (to > from && f.currentTime >= to && !f.dataset.over) { f.dataset.over = ''; f.pause(); } }} />}
    </div></div>}
    words={<div className={`${s.words} ${s.prose}`}><h1 dir="auto" className={s.title}>{idea.title}</h1><p dir="auto" className={s.say}><Rich text={idea.claim} /></p>{it?.link && <p><a className={s.source} href={it.link} target="_blank" rel="noreferrer">Watch on {it.name}</a></p>}</div>}
    dock={<Dock><Next onClick={onDone}>{done}</Next></Dock>} />;
}
