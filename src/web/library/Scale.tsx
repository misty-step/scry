import { memo, useLayoutEffect, useRef, useSyncExternalStore, type KeyboardEvent, type PointerEvent } from 'react';
import { MOMENTS, step, type Time } from './time';
import s from './scale.module.css';

const KNOB = 22;
/** Time, from now to next year. Drag it anywhere, or tap a moment. `said`: what it shows there, in words. */
export function Scale({ time, said }: { time: Time; said(x: number): string }) {
  const box = useRef<HTMLDivElement>(null), range = useRef<HTMLInputElement>(null), line = useRef<HTMLElement>(null), knob = useRef<HTMLSpanElement>(null), held = useRef<{ id: number; from: number; off: number; moved: boolean; r: DOMRect } | null>(null);
  // Moved without React, because it happens on every frame. The range is there for keys and screen readers: it follows when time stands still.
  useLayoutEffect(() => {
    const show = () => { const { x } = time; line.current!.style.transform = `scaleX(${x})`; knob.current!.style.transform = `translateX(${x * 100}%)`; if (time.resting) { range.current!.value = `${x}`; range.current!.setAttribute('aria-valuetext', said(x)); } };
    show(); return time.follow(show);
  }, [time, said]);
  const at = (e: PointerEvent, r: DOMRect) => (e.clientX - r.left - KNOB / 2) / (r.width - KNOB);
  const down = (e: PointerEvent) => {
    if (e.button || held.current) return;
    const r = box.current!.getBoundingClientRect(), here = at(e, r), near = Math.abs(here - time.x) * r.width < 32; time.warm();
    held.current = { id: e.pointerId, from: e.clientX, off: near ? here - time.x : 0, moved: false, r };
    // A finger may be on its way to scrolling the page; a mouse never is.
    if (e.pointerType === 'mouse') { box.current!.setPointerCapture(e.pointerId); if (!near) time.go(Math.min(1, Math.max(0, here)), 260); }
  };
  const move = (e: PointerEvent) => {
    const h = held.current; if (h?.id !== e.pointerId || (!h.moved && Math.abs(e.clientX - h.from) < 3)) return;
    if (!h.moved) { h.moved = true; box.current!.setPointerCapture(e.pointerId); }
    time.drag(at(e, h.r) - h.off);
  };
  const up = (e: PointerEvent) => { const h = held.current; if (h?.id !== e.pointerId) return; held.current = null; if (!h.moved && e.type === 'pointerup' && e.pointerType !== 'mouse') time.go(Math.min(1, Math.max(0, at(e, h.r)))); };
  const key = (e: KeyboardEvent) => {
    // On from where the last key was heading, however fast they come.
    const from = time.bound, on = () => step(from, 1), back = () => step(from, -1), to = ({ ArrowRight: on, ArrowUp: on, ArrowLeft: back, ArrowDown: back, PageUp: () => MOMENTS.find((m) => m.x > from + 0.001)?.x ?? 1, PageDown: () => MOMENTS.findLast((m) => m.x < from - 0.001)?.x ?? 0, Home: () => 0, End: () => 1 } as Record<string, () => number>)[e.key]?.();
    if (to !== undefined) { e.preventDefault(); time.go(to, e.repeat ? 60 : e.key.startsWith('Arrow') ? 160 : undefined); }
  };
  return <div className={s.time}>
    <div ref={box} className={s.scale} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      <input ref={range} type="range" min={0} max={1} step="any" defaultValue={0} onChange={(e) => time.go(Number(e.target.value), 200)} onKeyDown={key} aria-label="Look ahead, if you stopped today" />
      <span className={s.line}><i ref={line} /></span>
      <span ref={knob} className={s.knob}><i /></span>
    </div>
    <Moments time={time} />
  </div>;
}

/** Their names, to tap. The one it stands at is dark, and so is Now while it is the way back. */
const Moments = memo(function Moments({ time }: { time: Time }) {
  const here = useSyncExternalStore((f) => time.follow(f), () => MOMENTS.findIndex((m) => Math.abs(m.x - time.x) < 0.004)), away = useSyncExternalStore((f) => time.follow(f), () => time.x > 0);
  return <div className={s.moments} aria-hidden>{MOMENTS.map((m, n) => <button type="button" key={m.name} tabIndex={-1} style={{ left: `calc(${KNOB / 2}px + ${m.x} * (100% - ${KNOB}px))` }} data-here={n === here || undefined} data-back={(!n && away) || undefined} onClick={() => time.go(m.x)}>{m.name}</button>)}</div>;
});
