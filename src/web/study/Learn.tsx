import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { Step } from '../../shared/types';
import { Lesson } from '../lesson/Lesson';
import { Know } from '../lesson/parts';
import { useKeys } from './keys';
import { Mark } from './Mark';
import type { Sitting, View } from './sitting';
import s from './study.module.css';

/**
 * The lesson, then the picture standing there whole for a moment before the first question. The picture waits exactly behind
 * the lesson's own, so when the words leave nothing jumps: it is already there.
 */
export function Learn({ it, v, step, slot }: { it: Sitting; v: View; step: Extract<Step, { do: 'learn' }>; slot: RefObject<HTMLElement | null> }) {
  const whole = v.phase === 'whole', page = useRef<HTMLDivElement>(null), [begun, setBegun] = useState(false), begin = () => setBegun(true), opening = v.missed ? 'Not yet. Here it is from the start.' : step.because === 'easier' ? 'Here it is another way.' : '';
  useKeys(whole ? { Enter: () => it.hurry(), ' ': () => it.hurry() } : {});
  // A screen reader only reads out what changes in a place it knew before: first the place, then the words.
  const [said, say] = useState(''); useEffect(() => { const id = setTimeout(() => say(opening), 100); return () => clearTimeout(id); }, [opening]);
  useLayoutEffect(() => {
    const el = slot.current, show = page.current?.querySelector('[data-show]'); if (!el || !show) return;
    const put = () => { const r = show.getBoundingClientRect(); el.style.cssText = r.width > 40 && r.height > 40 ? `position:fixed;margin:0;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px` : ''; };
    put(); const watch = new ResizeObserver(put); watch.observe(show); return () => { watch.disconnect(); el.style.cssText = ''; };
  }, [slot, step.idea.id]);
  return <>
    <p className="sr" role="status">{said}</p>
    {opening && !whole && <p className={`${s.top} ${s.come}`} data-gone={begun || undefined} aria-hidden>{v.missed && <Mark is="miss" size={18} />}{opening}</p>}
    <div ref={page} onPointerUpCapture={begin} onClickCapture={begin} className={s.lesson} data-gone={whole || undefined} inert={whole}><Know value={step.prove && !v.missed ? () => it.prove() : null}><Lesson key={step.idea.id} lesson={step.lesson} idea={step.idea} ink={step.topic.ink} text={step.text || step.idea.claim} onDone={() => (whole ? it.hurry() : void it.taught())} /></Know></div>
    {whole && <button type="button" className={s.through} aria-label="Go on" onClick={() => it.hurry()} />}
  </>;
}
