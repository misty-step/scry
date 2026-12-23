import { useEffect, useRef, useState } from 'react';
import type { Lesson } from '../../shared/types';
import { call } from '../lib/api';
import { useGet } from '../lib/data';
import { useMode } from '../lib/look';
import { Rich } from '../ui/Rich';
import { faces, lookOf, pageOf, wordHere } from './frame';
import type { LessonProps } from './Lesson';
import s from './lesson.module.css';
import { Dock, Next, Sheet } from './parts';
import { Words } from './Words';

/** How long a plaything has to be ready. */
const PATIENCE = 3000;
/** Told once, however often it is opened, so that it can be mended. */
const told = new Set<string>();

/** What there is to play with about an idea, once `when` is so. */
export const usePlay = (idea: string, when: boolean): Lesson | null => useGet('idea', { id: idea }, { enabled: when, stale: 300_000 }).data?.lessons.findLast((l) => l.body.kind === 'play') ?? null;

/** A small working model, in a frame that can reach nothing: not the app, not the network. If it does not work, the words are there instead. */
export function Play({ lesson, onDone, done = 'Next', ...it }: LessonProps & { lesson: Lesson }) {
  const html = lesson.body.kind === 'play' ? lesson.body.html : '', frame = useRef<HTMLIFrameElement>(null), room = useRef<HTMLDivElement>(null), channel = useRef<MessagePort>(null), loads = useRef(0), mode = useMode();
  const [page, setPage] = useState<string>(), [ready, setReady] = useState(false), [broken, setBroken] = useState(false), [tall, setTall] = useState<number>();
  const fail = (why: string) => { setBroken(true); if (!told.has(lesson.id)) { told.add(lesson.id); void call('mend_lesson', { id: lesson.id, why: why.slice(0, 400) }).catch(() => {}); } };

  useEffect(() => { let live = true; void faces().then((f) => { if (live) setPage(pageOf(html, lookOf(room.current!), f, wordHere())); }); return () => { live = false; channel.current?.close(); }; }, [html]);
  useEffect(() => { if (!page || ready) return; const late = setTimeout(() => fail('It was not ready in three seconds.'), PATIENCE); return () => clearTimeout(late); }, [page, ready]);
  // Light and dark reach it live, without starting it again.
  useEffect(() => { if (room.current) channel.current?.postMessage(lookOf(room.current)); }, [mode, it.ink]);
  const loaded = () => {
    // It loads once. A second time means it tried to go somewhere else.
    if (++loads.current > 1) { fail('It tried to open another page.'); return; }
    const { port1, port2 } = new MessageChannel(); channel.current = port1;
    port1.onmessage = ({ data }: MessageEvent<{ ready?: boolean; size?: number; error?: string }>) => { if (typeof data?.error === 'string') fail(data.error); else if (data?.ready) setReady(true); else if (typeof data?.size === 'number') setTall(Math.min(4000, Math.max(0, data.size))); };
    frame.current!.contentWindow!.postMessage('scry', '*', [port2]); port1.postMessage(lookOf(room.current!));
  };

  if (broken) return <Words {...it} lesson={null} onDone={onDone} done={done} instead />;
  return <Sheet name={it.idea.title} ink={it.ink} keys={{ ArrowRight: onDone, Enter: onDone }}
    show={<div ref={room} className={s.show}>{page && <iframe ref={frame} className={s.frame} data-ready={ready || undefined} style={tall ? { height: tall, maxHeight: '100%' } : undefined} title={it.idea.title} sandbox="allow-scripts" srcDoc={page} onLoad={loaded} />}</div>}
    words={<div className={`${s.words} ${s.beside}`}><h1 dir="auto" className={s.title}>{it.idea.title}</h1><p dir="auto" className={s.say}><Rich text={it.idea.claim} /></p></div>}
    dock={<Dock><Next onClick={onDone}>{done}</Next></Dock>} />;
}
