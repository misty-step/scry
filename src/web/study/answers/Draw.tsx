import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { useMode } from '../../lib/look';
import { Button, IconButton } from '../../ui/Button';
import { useDraft } from '../draft';
import { useKeys } from '../keys';
import { keepTouches } from '../touch';
import c from './answers.module.css';
import { Done } from './Done';
import { sheet, trace, type Stroke } from './ink';
import type { Kind } from './kind';

const read = (t: string): Stroke[] => { try { return t ? (JSON.parse(t) as Stroke[]) : []; } catch { return []; } };
/** A square to draw in, where the picture will be. */
export function Draw({ q, it, v, told, slot, aside }: Kind<'draw'>) {
  const [draft, setDraft, clear] = useDraft(q.id), [lines, setLines] = useState<Stroke[]>(() => read(draft)), past = useRef<Stroke[][]>([]), canvas = useRef<HTMLCanvasElement>(null), now = useRef<Stroke | null>(null), id = useRef(-1), mode = useMode(), busy = v.phase === 'judging';
  const [room, setRoom] = useState<HTMLElement | null>(null); useEffect(() => setRoom(slot.current), [slot]);
  const put = (next: Stroke[]) => { setLines(next); setDraft(next.length ? JSON.stringify(next) : ''); };
  const paint = () => { const el = canvas.current; if (!el) return; const side = Math.round(el.clientWidth * Math.min(3, devicePixelRatio)); if (el.width !== side) el.width = el.height = side; const g = el.getContext('2d') as CanvasRenderingContext2D; g.clearRect(0, 0, side, side); g.strokeStyle = getComputedStyle(el).color; for (const l of lines) trace(g, l, side); if (now.current) trace(g, now.current, side); };
  const latest = useRef(paint); latest.current = paint;
  useLayoutEffect(paint, [lines, mode, room]);
  useEffect(() => { const el = canvas.current; if (!el) return; const o = new ResizeObserver(() => latest.current()); o.observe(el); const off = keepTouches(el); return () => { off(); o.disconnect(); }; }, [room]);
  const at = (e: { clientX: number; clientY: number }): Stroke[number] => { const r = canvas.current!.getBoundingClientRect(); return [Math.round(((e.clientX - r.left) / r.width) * 2000) / 2000, Math.round(((e.clientY - r.top) / r.height) * 2000) / 2000]; };
  const down = (e: PointerEvent) => { if (busy || now.current || e.button) return; e.currentTarget.setPointerCapture(e.pointerId); id.current = e.pointerId; now.current = [at(e)]; paint(); };
  const drag = (e: PointerEvent) => { if (!now.current || e.pointerId !== id.current) return; const all = e.nativeEvent.getCoalescedEvents?.() ?? []; for (const p of all.length ? all : [e.nativeEvent]) { const next = at(p), last = now.current.at(-1)!; if (Math.hypot(next[0] - last[0], next[1] - last[1]) > 0.003) now.current.push(next); } paint(); };
  const up = (e: PointerEvent) => { if (!now.current || e.pointerId !== id.current) return; const line = now.current; now.current = null; past.current.push(lines); put([...lines, line]); };
  const undo = () => { const was = past.current.pop(); put(was ?? lines.slice(0, -1)); }, wipe = () => { past.current.push(lines); put([]); };
  useKeys(told ? {} : { Escape: lines.length ? undo : undefined });
  if (told) return null;
  return <>
    {room && createPortal(<div className={c.sheet}><canvas ref={canvas} role="img" aria-label={lines.length ? `Your drawing, ${lines.length} ${lines.length === 1 ? 'line' : 'lines'}` : 'Draw here'} onPointerDown={down} onPointerMove={drag} onPointerUp={up} onPointerCancel={up} /></div>, room)}
    {aside && createPortal(<><IconButton icon="undo" label="Undo" disabled={(!lines.length && !past.current.length) || busy} onClick={undo} /><Button look="bare" size="small" disabled={!lines.length || busy} onClick={wipe}>Clear</Button></>, aside)}
    <Done ready={lines.length > 0 && !busy} send={() => { clear(); it.answer({ how: 'drawn', drawing: sheet(lines) }); }} />
  </>;
}
