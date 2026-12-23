import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { amount } from '../../../shared/judge';
import { amountIn } from '../../../shared/numbers';
import { isTouch } from '../../lib/look';
import { toast } from '../../ui/Toast';
import { textSize } from '../fit';
import s from '../study.module.css';
import { keepTouches } from '../touch';
import c from './answers.module.css';
import { Done, Talk } from './Done';
import type { Kind } from './kind';
import { brief, large, marks, move, numberAt, placeOf } from './scale';

const pc = (x: number) => `${x * 100}%`, edge = (x: number, near: number) => (x < near ? 'left' : x > 1 - near ? 'right' : undefined);
/** A number on a scale: drag it, type it, say it, or nudge it with the arrows. Until they touch it the knob is hollow and the number unsaid. */
export function Estimate({ q, body, it, told, level, about }: Kind<'estimate'>) {
  const year = body.scale === 'year', unit = body.unit || (year ? 'year' : ''), [on, setN] = useState<number | null>(null), [typed, setTyped] = useState<string | null>(null), track = useRef<HTMLDivElement>(null), box = useRef<HTMLInputElement>(null);
  // Once it is answered the mark is what was sent, however it was said.
  const n = told ? (told.reply.pick?.[0] ?? null) : on;
  const at = (e: PointerEvent) => { const r = track.current!.getBoundingClientRect(); setTyped(null); setN(numberAt(body, (e.clientX - r.left) / r.width)); };
  const nudge = (by: number) => { setTyped(null); setN((x) => move(body, x ?? numberAt(body, 0.5), x === null ? 0 : by)); };
  const read = (t: string) => amountIn(t, body.unit, body.scale === 'log'), type = (t: string) => { setTyped(t); setN(read(t)); };
  const send = () => { if (n !== null) it.answer({ how: 'set', pick: [n], text: amount(n, unit) }); };
  const hear = (t: string) => { const x = read(t); if (x !== null) it.answer({ how: 'spoken', pick: [x], text: t }); else toast({ say: 'There was no number in that. Say it again, or set it on the scale.' }); };
  const keys = (e: KeyboardEvent) => { const by = ({ ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 10, PageDown: -10 } as Record<string, number>)[e.key]; if (by) { e.preventDefault(); nudge(by * (e.shiftKey ? 10 : 1)); } else if (e.key === 'Enter' && n !== null && !told) { e.preventDefault(); send(); } };
  useEffect(() => { if (!told && !isTouch()) box.current?.focus({ preventScroll: true }); }, []); useEffect(() => keepTouches(track.current!), []);

  const mine = n === null ? null : placeOf(body, n), true_ = placeOf(body, body.value), shown = typed ?? (n === null ? '' : large(body, n));
  const from = placeOf(body, body.scale === 'log' ? body.value / (1 + body.within / Math.abs(body.value || 1)) : body.value - body.within), to = placeOf(body, body.scale === 'log' ? body.value * (1 + body.within / Math.abs(body.value || 1)) : body.value + body.within);
  return <>
    <div className={`${s.part} ${c.estimate}`}>
      {!told && <label className={c.number}><input ref={box} className={c.digits} value={shown} placeholder="?" inputMode="decimal" autoComplete="off" aria-label={`${q.prompt} Your estimate${unit && unit !== 'year' ? ` in ${unit}` : ''}`} enterKeyHint="done" style={{ width: `${Math.max(1, shown.length * 0.94) + 0.3}ch` }} onChange={(e) => type(e.target.value)} onKeyDown={keys} onFocus={(e) => e.target.select()} />{unit && unit !== 'year' && <span>{unit}</span>}</label>}
      <div className={c.track} ref={track} role="slider" tabIndex={told ? -1 : 0} aria-label="Scale" aria-disabled={!!told} aria-valuemin={body.low} aria-valuemax={body.high} aria-valuenow={n ?? undefined} aria-valuetext={n === null ? 'Not set' : amount(n, unit)} onKeyDown={told ? undefined : keys}
        onPointerDown={(e) => { if (told || e.button) return; e.currentTarget.setPointerCapture(e.pointerId); box.current?.blur(); at(e); }} onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) at(e); }}>
        <i className={c.line} />{told && <i className={c.band} style={{ left: pc(from), width: pc(to - from) }} />}
        {marks(body, 4 / textSize()).map((m) => <i key={m} className={c.tick} style={{ left: pc(placeOf(body, m)) }}><span data-edge={edge(placeOf(body, m), 0.05)}>{brief(body, m)}</span></i>)}
        {mine === null && !told && <i className={c.knob} data-idle style={{ left: '50%' }} />}
        {mine !== null && <i className={c.knob} data-was={!!told || undefined} style={{ left: pc(mine) }}>{told && told.judged.outcome !== 'right' && <b data-edge={edge(mine, 0.16)}>{[large(body, n!), year ? '' : unit].filter(Boolean).join(' ')}</b>}</i>}
        {told && <i className={c.true} style={{ left: pc(true_) }} />}
      </div>
    </div>
    {!told && <Done ready={n !== null} send={send}><Talk onText={hear} about={about} level={level} /></Done>}
  </>;
}
