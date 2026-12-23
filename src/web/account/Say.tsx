import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { call } from '../lib/api';
import { tellProblem } from '../lib/data';
import { Button, IconButton } from '../ui/Button';
import { Sheet } from '../ui/Sheet';
import { toast } from '../ui/Toast';
import s from './say.module.css';
import { finish, thick, type Line, type Shot } from './snapshot';

/** A line of text and the screen it is about, which can be drawn on. */
export function Say({ shot, at, open, onClose }: { shot: Shot; at: string; open: boolean; onClose(): void }) {
  const [picture, setPicture] = useState<HTMLCanvasElement | null>(null), [out, setOut] = useState(false), [lines, setLines] = useState<Line[]>([]), [say, setSay] = useState(''), [busy, setBusy] = useState(false), shown = !out && picture;
  useEffect(() => { let live = true; void shot.picture.then((p) => { if (!live) return; if (p) setPicture(p); else setOut(true); }); return () => { live = false; }; }, [shot]);
  const send = async () => {
    setBusy(true);
    try {
      const ink = getComputedStyle(document.documentElement), screenshot = shown ? await finish(shown, shot, lines, { line: ink.getPropertyValue('--vermilion').trim(), halo: ink.getPropertyValue('--bg').trim() }) : null;
      await call('feedback', { say: say.trim(), at, ...(screenshot ? { screenshot } : {}) }); onClose(); toast({ say: 'Sent. Thank you.' });
    } catch (e) { tellProblem(e); } finally { setBusy(false); }
  };
  return <Sheet open={open} onClose={onClose} title="Send feedback" tall={!out && shot.h > shot.w}>
    <form className={s.say} data-tall={(!out && shot.h > shot.w) || undefined} onSubmit={(e) => { e.preventDefault(); if (say.trim() || lines.length) void send(); }}>
      {!out && <Screen shot={shot} picture={picture} lines={lines} onLines={setLines} onOut={() => { setOut(true); toast({ say: 'The picture stays here.', act: { label: 'Undo', run: () => setOut(false) } }); }} />}
      <textarea className={s.words} aria-label="What you want to say" placeholder={out ? 'What should change?' : 'What should change? You can draw on the picture.'} rows={2} maxLength={4000} value={say} onChange={(e) => setSay(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) e.currentTarget.form?.requestSubmit(); }} />
      <div className={s.send}><Button type="submit" look="main" wide busy={busy} disabled={!say.trim() && !lines.length}>Send</Button></div>
    </form>
  </Sheet>;
}

/** The picture, and a finger or a mouse to draw on it with. */
function Screen({ shot: { w, h }, picture, lines, onLines, onOut }: { shot: Shot; picture: HTMLCanvasElement | null; lines: Line[]; onLines(to: Line[]): void; onOut(): void }) {
  const view = useRef<HTMLCanvasElement>(null), points = useRef<[number, number][]>([]), [now, setNow] = useState<Line | null>(null), wide = thick(w, h);
  useEffect(() => { const c = view.current; if (!c || !picture) return; c.width = picture.width; c.height = picture.height; c.getContext('2d')!.drawImage(picture, 0, 0); }, [picture]);
  const where = (e: { clientX: number; clientY: number }, box: DOMRect): [number, number] => [((e.clientX - box.left) / box.width) * w, ((e.clientY - box.top) / box.height) * h];
  const down = (e: PointerEvent<SVGSVGElement>) => { if (!picture || !e.isPrimary || e.button) return; e.currentTarget.setPointerCapture(e.pointerId); points.current = [where(e, e.currentTarget.getBoundingClientRect())]; setNow(path(points.current)); };
  const move = (e: PointerEvent<SVGSVGElement>) => { if (now === null || !e.isPrimary) return; const box = e.currentTarget.getBoundingClientRect(); for (const p of e.nativeEvent.getCoalescedEvents?.() ?? [e]) points.current.push(where(p, box)); setNow(path(points.current)); };
  const up = () => { if (now !== null) { onLines([...lines, now]); setNow(null); } };
  return <div className={s.screen} style={{ aspectRatio: `${w} / ${h}`, '--ratio': w / h } as CSSProperties} data-base-ui-swipe-ignore="">
    <canvas ref={view} data-ready={!!picture || undefined} />
    <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label="Your screen. Draw on it to point something out." onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => setNow(null)}>
      {[...lines, ...(now === null ? [] : [now])].map((d, i) => <g key={i}><path d={d} stroke="var(--bg)" strokeWidth={wide * 1.7} /><path d={d} stroke="var(--vermilion)" strokeWidth={wide} /></g>)}
    </svg>
    <span className={s.corner}>{lines.length ? <IconButton icon="undo" label="Undo the last line" onClick={() => onLines(lines.slice(0, -1))} /> : <IconButton icon="close" label="Leave the picture out" onClick={onOut} />}</span>
  </div>;
}

/** A smooth line through where the finger was. A tap makes a dot. */
function path(p: [number, number][]): Line {
  const [x, y] = p[0]!, at = (n: number) => n.toFixed(1); let d = `M${at(x)} ${at(y)}`;
  if (p.length < 3) return `${d}L${at((p.at(-1)!)[0] + 0.1)} ${at((p.at(-1)!)[1])}`;
  for (let i = 1; i < p.length - 1; i++) { const [a, b] = p[i]!, [c, e] = p[i + 1]!; d += `Q${at(a)} ${at(b)} ${at((a + c) / 2)} ${at((b + e) / 2)}`; }
  return d;
}
