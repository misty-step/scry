import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { DAY, standing, until } from '../../shared/memory';
import type { IdeaFull } from '../../shared/types';
import { seedOf } from '../grains/set';
import { now as clock, tz } from '../lib/api';
import { useMode } from '../lib/look';
import { isStill } from '../study/keys';
import { pastOf, type Past } from './past';
import { drawStrand, strand } from './strand';
import { ahead } from './time';
import s from './memory.module.css';

const MIDDLE = 40, EDGE = 7, GATHER = 700, DOT = 4.5, APART = 14;
const day = (at: number, now: number) => new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'long', ...(new Date(at).getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }) });
const WENT = { right: 'You had it.', close: 'You were close.', miss: 'You missed it.' };

/** What is pointed at: an answer, or a moment still to come. */
type Seen = { answer: number } | { x: number } | null;

/** How this idea has held, from the first answer to now, and how it would fade from here. Each answer is a dot: filled when they had it, hollow when not. */
export function MemoryLine({ i }: { i: IdeaFull }) {
  const [at] = useState(clock), [wide, setWide] = useState(0), past = useMemo(() => pastOf(i.answers, i.memory, at, APART / ((wide || 350) - 2 * EDGE)), [i.answers, i.memory, at, wide]), box = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), [seen, setSeen] = useState<Seen>(null), mode = useMode();
  useEffect(() => { if (!box.current) return; const w = new ResizeObserver(([e]) => setWide(e!.contentRect.width)); w.observe(box.current); return () => w.disconnect(); }, [!past]);
  useGathering(canvas, useMemo(() => (past && wide ? strand(past, wide - 2 * EDGE, seedOf(i.id)) : []), [past, wide, i.id]), mode);
  if (!past) return null;
  // Sixty answers are sixty small dots.
  const X = (x: number) => EDGE + x * (wide - 2 * EDGE), n = past.answers.length, r = Math.max(2.5, Math.min(DOT, (X(past.today) / Math.max(1, n)) * 0.36)), chosen = seen && 'answer' in seen ? seen.answer : -1, later = seen && 'x' in seen ? seen.x : null;
  const point = (e: PointerEvent) => { if (e.pointerType !== 'mouse' && !e.buttons) return; const r = box.current!.getBoundingClientRect(); setSeen(nearest(past, (e.clientX - r.left - EDGE) / (r.width - 2 * EDGE), 14 / r.width)); };
  // The same for the keyboard and for screen readers: one stop for every answer, one for today, and four ahead.
  const stops: Seen[] = [...past.answers.map((_, k) => ({ answer: k })), null, ...[1, 7, 91, 365].map((d) => ({ x: past.xOf(at + d * DAY) }))], stop = seen === null ? n : chosen >= 0 ? chosen : n + 1 + [1, 7, 91].filter((d) => past.xOf(at + (d + 0.5) * DAY) < later!).length;
  const says = sentence(i, past, seen, at);
  return <section className={s.memory} aria-label="Your memory of it">
    <div ref={box} className={s.box} onPointerDown={(e) => { box.current!.setPointerCapture(e.pointerId); point(e); }} onPointerMove={point} onPointerLeave={(e) => { if (e.pointerType === 'mouse') setSeen(null); }}>
      <canvas ref={canvas} aria-hidden />
      {wide > 0 && <svg width={wide} height={MIDDLE * 2} aria-hidden>
        <line className={s.today} data-off={later !== null || undefined} x1={X(past.today)} x2={X(past.today)} y1={MIDDLE - 14} y2={MIDDLE * 2} />
        {past.answers.map(({ row, x }, k) => <circle key={row.id} className={s.dot} data-missed={row.outcome === 'miss' || undefined} data-on={k === chosen || undefined} cx={X(x)} cy={MIDDLE} r={k === chosen ? DOT + 2 : r} />)}
        {later !== null && <><line className={s.today} x1={X(later)} x2={X(later)} y1={MIDDLE - 14} y2={MIDDLE * 2} /><circle className={s.dot} cx={X(later)} cy={MIDDLE} r={DOT} /></>}
      </svg>}
      <input type="range" className={s.keys} aria-label="Your memory of it, answer by answer" aria-valuetext={says} min={0} max={stops.length - 1} value={stop} onChange={(e) => setSeen(stops[Number(e.target.value)] ?? null)} onBlur={() => setSeen(null)} />
    </div>
    <div className={s.ends} aria-hidden>{past.today > 0.34 && <span>{day(past.when(0), at)}</span>}<span className={s.now} style={past.today > 0.06 ? { left: X(past.today) } : { left: 0, transform: 'none' }}>Today</span><span className={s.last}>Next year</span></div>
    <p className={s.says} aria-hidden>{says}</p>
  </section>;
}

/** The line comes together from dust the first time it is seen. */
function useGathering(canvas: React.RefObject<HTMLCanvasElement | null>, grains: ReturnType<typeof strand>, mode: string) {
  const done = useRef(false);
  useEffect(() => {
    const el = canvas.current; if (!el || !grains.length) return;
    const css = getComputedStyle(document.documentElement), look = { edge: EDGE, middle: MIDDLE, ink: css.getPropertyValue('--ink').trim(), later: css.getPropertyValue('--ink-3').trim() }, draw = (gone: number) => drawStrand(el, grains, { ...look, gone });
    if (done.current || isStill()) { done.current = true; draw(0); return; }
    let frame = 0, start = 0; draw(1);
    const tick = (t: number) => { start ||= t; const k = Math.min(1, (t - start) / GATHER); draw(Math.pow(1 - k, 3)); if (k < 1) frame = requestAnimationFrame(tick); }, eye = new IntersectionObserver(([e]) => { if (e!.isIntersecting) { eye.disconnect(); done.current = true; frame = requestAnimationFrame(tick); } }, { threshold: 1 });
    eye.observe(el); return () => { eye.disconnect(); cancelAnimationFrame(frame); };
  }, [canvas, grains, mode]);
}

function nearest(past: Past, x: number, slack: number): Seen {
  if (x > past.today + slack) return { x: Math.min(1, x) };
  let best = -1; past.answers.forEach(({ x: ax }, k) => { if (best < 0 || Math.abs(ax - x) < Math.abs(past.answers[best]!.x - x)) best = k; });
  return best < 0 ? null : { answer: best };
}
const quoted = (said: string) => { const t = said.trim(); return (t.length > 120 ? t.slice(0, 120).replace(/\s+\S*$/, '') + '…' : t).replace(/[.\s]+$/, ''); };
const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);
function sentence(i: IdeaFull, past: Past, seen: Seen, at: number): string {
  if (seen && 'answer' in seen) { const { row } = past.answers[seen.answer]!; return [`${day(row.at, at)}: ${row.prompt}`, row.said.trim() && `You said “${quoted(row.said)}”.`, row.by !== 'waiting' && WENT[row.outcome]].filter(Boolean).join(' '); }
  if (seen) { const t = past.when(seen.x), when = ahead((t - at) / DAY), chance = Math.round(standing(i.memory, t) * 100); return `${when[0]!.toUpperCase() + when.slice(1)}, left alone, you would have about ${/^(8|11$|18$)/.test(`${chance}`) ? 'an' : 'a'} ${chance}% chance of recalling it.`; }
  const n = i.answers.length, missed = i.answers.filter((a) => a.outcome === 'miss').length;
  return [n > 0 && `Asked ${n >= 60 ? 'more than 60 times' : times(n)}${missed ? `, missed ${times(missed)}` : ''}.`, i.memory && !i.archived && (i.memory.due <= at ? 'It is ready to be asked again.' : `Back ${until(i.memory.due, at, tz)}.`)].filter(Boolean).join(' ');
}
