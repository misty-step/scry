import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useLocation, useSearch } from 'wouter';
import { Picture } from '../grains/Picture';
import { useGet, client, tellProblem } from '../lib/data';
import { Nav } from '../ui/Nav';
import s from './bring.module.css';
import { dropped, pasted } from './files';
import { Going } from './Going';
import { Look } from './Look';
import { Reading } from './Reading';
import { Receipt } from './Receipt';
import { Start } from './Start';
import { forgive, hand, opened, seen, useWay } from './way';
import { headline, many } from './words';

/**
 * Where everything someone already has comes in. The address says what is on the page, so a reload or the back button never loses an import:
 * ?job= is one coming in or its receipt, ?look= a file to look at first, ?reading what was marked while reading.
 */
export function Bring() {
  const [, go] = useLocation(), ask = new URLSearchParams(useSearch()), way = useWay(), jobs = (ask.get('job') ?? '').split(',').filter(Boolean), file = ask.get('look') ?? '';
  const state = useGet('receipt', { job: jobs[0] ?? '' }, { enabled: !!jobs.length && !way.going, every: (d) => (d && (d.state === 'done' || d.state === 'failed') ? false : 700) }), r = jobs.length && state.data?.id === jobs[0] ? state.data : undefined;
  const place = way.going ? 'going' : jobs.length ? (r?.state === 'done' || r?.state === 'failed' ? 'receipt' : 'going') : file ? 'look' : ask.has('reading') ? 'reading' : 'start';

  // Someone may leave while it is on its way, and is told when it is in.
  const going = useRef<string[]>([]); going.current = place === 'going' ? jobs : []; useEffect(() => { const left = opened(); return () => left(going.current); }, []);
  // All of it has been sent: show what became of it.
  useEffect(() => {
    if (way.going || !way.there) return; const { jobs, look, topic } = way.there; seen(); if (way.wrong && (jobs.length || topic)) { tellProblem(way.wrong); forgive(); }
    go(jobs.length ? '/bring?job=' + jobs.join() : look ? '/bring?look=' + look : `/topic/${topic}`, { replace: place !== 'start' });
  }, [way.going, way.there]);
  // Once it is in, everything else in the app has changed.
  const ended = r && r.state !== 'waiting' && r.state !== 'running' ? r.id : ''; useEffect(() => { if (ended) void client.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'receipt' }); }, [ended]);
  const problem = state.error; useEffect(() => { if (problem && jobs.length) { tellProblem(problem); go('/bring', { replace: true }); } }, [problem]);

  // Whatever is let go of anywhere on the page is taken, and what is copied can be pasted.
  const [over, setOver] = useState(false), scene = useRef<HTMLDivElement>(null), own = useRef(false);
  useEffect(() => {
    let left = 0; const mine = (e: DragEvent) => !own.current && !!e.dataTransfer?.types.includes('Files');
    const hover = (e: DragEvent) => { if (!mine(e)) return; e.preventDefault(); e.dataTransfer!.dropEffect = 'copy'; clearTimeout(left); left = window.setTimeout(out, 180); setOver(true); scene.current?.dispatchEvent(new PointerEvent('pointermove', { clientX: e.clientX, clientY: e.clientY, pointerType: 'mouse', bubbles: false })); };
    const out = () => { setOver(false); scene.current?.dispatchEvent(new PointerEvent('pointerleave')); };
    const drop = (e: DragEvent) => { if (!mine(e)) return; e.preventDefault(); out(); void dropped(e.dataTransfer!).then(hand); };
    const paste = (e: ClipboardEvent) => { if ((e.target as Element | null)?.closest?.('input,textarea,[contenteditable],[role=dialog]')) return; const files = [...(e.clipboardData?.files ?? [])], text = e.clipboardData?.getData('text/plain') ?? ''; if (text.trim()) { e.preventDefault(); hand([pasted(text)]); } else if (files.length) { e.preventDefault(); hand(files); } };
    const from = () => { own.current = true; }, to = () => { own.current = false; };
    addEventListener('dragenter', hover); addEventListener('dragover', hover); addEventListener('drop', drop); addEventListener('paste', paste); addEventListener('dragstart', from); addEventListener('dragend', to);
    return () => { clearTimeout(left); removeEventListener('dragenter', hover); removeEventListener('dragover', hover); removeEventListener('drop', drop); removeEventListener('paste', paste); removeEventListener('dragstart', from); removeEventListener('dragend', to); };
  }, []);

  // One picture for the whole way: dust, then the number of ideas taking shape as they arrive, then as much of it in place as they know today.
  const [count, setCount] = useState(0), slot = useRef<HTMLDivElement>(null), n = place === 'look' ? count : !r || way.going ? 0 : place === 'receipt' ? headline(r).n : r.share >= 0.86 ? r.ideas || r.of : r.of, stood = useRef(0); if (n || place !== 'going') stood.current = n;
  const number = stood.current, known = r?.knows && number ? Math.min(1, r.knows.now / number) : 0, hold = !number || r?.undone ? 0 : place === 'going' ? r?.share ?? 0 : known && r?.kind !== 'hard' ? known : 1, pale = !!number && (place === 'look' || (place === 'receipt' && !!r && headline(r).of === 'ideas' && !known && !r.undone && r.kind !== 'hard'));       // pale is what is not learned yet, here as everywhere
  const words = useRef<HTMLDivElement>(null), first = useRef(true);
  // Where the eye goes, the screen reader goes.
  useEffect(() => { if (first.current) { first.current = false; return; } scrollTo(0, 0); words.current?.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true }); }, [place, jobs[0]]);

  return <main className={s.page} data-at={place} data-over={over || undefined}><Nav back={place === 'look' || place === 'reading' ? '/bring' : '/library'} />
    <div className={s.scene} ref={scene} data-pale={pale || undefined} aria-hidden><div className={s.slot} data-wide={number ? '' : undefined} style={{ '--wide': wide(number) } as CSSProperties} ref={slot} /><Picture of={{ id: 'bring' + number, picture: null, glyph: number ? many(number) : 'S' }} hold={hold} judging={over || (place === 'going' && !number)} slot={slot} ms={place === 'going' ? 1100 : 900} /></div>
    <div className={s.words} ref={words}>
      {place === 'start' && <Start over={over} wrong={way.wrong} />}
      {place === 'going' && <Going way={way.going} r={r} called={way.names[jobs[0] ?? '']} more={jobs.length - 1} />}
      {place === 'look' && <Look key={file} file={file} onCount={setCount} />}
      {place === 'receipt' && r && <Receipt key={r.id} r={r} others={jobs.slice(1)} />}
      {place === 'reading' && <Reading />}
    </div>
  </main>;
}
/** How much wider than tall a number is, in digits of the display face: a long one is set across the page, a short one no taller than its room. */
const wide = (n: number) => { const t = many(n), em = (t.length - (t.match(/,/g)?.length ?? 0)) * 0.56 + (t.match(/,/g)?.length ?? 0) * 0.27; return Math.max(1.2, em / 0.85).toFixed(2); };
