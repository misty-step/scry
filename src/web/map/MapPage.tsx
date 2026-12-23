import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import { inside } from '../../shared/map';
import { standing } from '../../shared/memory';
import type { IdeaCard, Ink, TopicCard } from '../../shared/types';
import { Grains } from '../grains/Picture';
import { now } from '../lib/api';
import { useGet } from '../lib/data';
import { fade, useMode } from '../lib/look';
import { Trouble } from '../library/Frame';
import { Scale } from '../library/Scale';
import { useX } from '../library/Tile';
import { ahead, counter, daysAt, memoriesOf, Passing, strength, whenAt } from '../library/time';
import { Button, IconButton } from '../ui/Button';
import { Nav } from '../ui/Nav';
import { around, toMap, zoomAt, type View } from './camera';
import s from './map.module.css';
import { Sky, type Star } from './sky';
import { Words, type Region } from './words';

interface Placed extends Star { card: IdeaCard }
interface Region2 extends Region { ink: Ink }
/** Come back to where you were, with the same idea chosen. */
let kept: { view: View; idea: string | null } | null = null;

export function MapPage() {
  const { data: library, error } = useGet('library', { brief: true }, { every: (d) => (d?.topics.some((t) => t.making) ? 1500 : false) }), { data: plan, refetch } = useGet('map', {}), mode = useMode();
  const canvas = useRef<HTMLCanvasElement>(null), words = useRef<HTMLDivElement>(null), foot = useRef<HTMLDivElement>(null), sky = useRef<Sky>(null), names = useRef<Words>(null), [, go] = useLocation(), asked = new URLSearchParams(useSearch()).get('idea');
  const [chosen, setChosen] = useState<string | null>(null), [time] = useState(() => new Passing()), x = useX(time), hover = useRef<string | null>(null), pick = useRef<string | null>(null); pick.current = chosen;
  const at = useMemo(now, [library]), when = whenAt(at, x), topics = library?.topics ?? [];
  useEffect(() => { if (library && plan && library.topics.some((t) => !plan.seats.some((p) => p.id === t.id))) void refetch(); }, [library]);

  const { stars, regions } = useMemo(() => {
    const seats = new Map(plan?.seats.map((p) => [p.id, p])), stars: Placed[] = [], regions: Region2[] = [];
    for (const t of topics) {
      const seat = seats.get(t.id); if (!seat || !t.ideas.length) continue;
      const plot = inside(t.kind, t.ideas, t.title);
      for (const i of t.ideas) { const [dx, dy] = plot.at.get(i.id)!; stars.push({ id: i.id, x: seat.x + dx, y: seat.y + dy, ink: t.ink, picture: i.picture, glyph: i.glyph || i.title.charAt(0), kind: i.kind, title: i.title, where: i.where, pale: !i.memory, hold: standing(i.memory, when), card: i }); }
      regions.push({ id: t.id, title: t.title, x: seat.x, y: seat.y, w: plot.w, h: plot.h, r: plot.r, wide: plot.name.wide, font: fade(strength(memoriesOf(t.ideas), when)), pale: !t.ideas.some((i) => i.memory), ink: t.ink });
    }
    return { stars, regions };
  }, [library, plan]);
  const byId = useMemo(() => new Map(stars.map((p) => [p.id, p])), [stars]), latest = useRef({ stars, regions, byId }); latest.current = { stars, regions, byId };
  const room = () => { const wide = (sky.current?.box.w ?? 0) >= 900, beside = wide && !!pick.current; return { top: 64, bottom: wide ? 40 : (foot.current?.offsetHeight ?? 120) + 4, side: 18, left: beside ? 460 : 18 }; };
  const whole = (): View => { const r = latest.current.regions, box = sky.current!.box, x0 = Math.min(...r.map((t) => t.x - t.w)), x1 = Math.max(...r.map((t) => t.x + t.w)), y0 = Math.min(...r.map((t) => t.y - t.h - 1)), y1 = Math.max(...r.map((t) => t.y + t.h)), pad = room(), scale = Math.min(96, (box.w - 2 * pad.side) / (x1 - x0), (box.h - pad.top - pad.bottom) / (y1 - y0)); return { x: (x0 + x1) / 2, y: (y0 + y1) / 2 + (pad.bottom - pad.top) / 2 / scale, scale }; };

  // The canvas and the names over it live outside React: they move on every frame.
  const shown = useRef(false);
  useEffect(() => {
    const w = (names.current = new Words(words.current!)), k = (sky.current = new Sky(canvas.current!, () => { if (shown.current) kept = { view: k.view, idea: pick.current }; w.place(k.view, k.box, latest.current.stars, 52, hover.current ?? pick.current, !!pick.current); }));
    return () => { k.stop(); sky.current = null; };
  }, []);
  useEffect(() => { sky.current?.colour(mode); }, [mode]);
  useEffect(() => {
    const k = sky.current; if (!k || !stars.length) return;
    k.show(stars, plan!.links); names.current!.topics(regions); const xs = stars.map((p) => p.x), ys = stars.map((p) => p.y); k.edge = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys) - 1, y1: Math.max(...ys) + 1 };
    if (!shown.current) { const idea = kept?.idea; shown.current = true; k.look(kept?.view ?? whole()); if (asked && byId.has(asked)) choose(asked); else if (idea && byId.has(idea)) mark(idea); }
  }, [stars, regions]);
  useEffect(() => { const k = sky.current; if (!k || !stars.length) return; k.strengths((id) => standing(byId.get(id)?.card.memory ?? null, when)); const write = () => names.current!.topics(regions.map((r) => ({ ...r, font: fade(strength(memoriesOf(topics.find((t) => t.id === r.id)!.ideas), when)) }))); write(); document.fonts.addEventListener('loadingdone', write); return () => document.fonts.removeEventListener('loadingdone', write); }, [when, stars]);

  const mark = (id: string | null) => { setChosen(id); sky.current!.choose(id); };
  const choose = (id: string | null) => {
    const k = sky.current!; mark(id); if (!id) return;
    const it = latest.current.byId.get(id)!, box = k.box, scale = Math.max(k.view.scale, Math.min(150, box.w * 0.34)); requestAnimationFrame(() => k.fly(around({ x: it.x, y: it.y, r: (Math.min(box.w, box.h) / scale) * 0.36 }, box, room(), scale)));
  };
  const back = () => { if (pick.current) choose(null); else sky.current!.fly(whole()); };

  /** What is under a point: an idea when they can be told apart, otherwise the topic. */
  const under = (sx: number, sy: number) => {
    const k = sky.current!, [mx, my] = toMap(k.view, k.box, sx, sy), { stars, regions } = latest.current;
    if (k.view.scale > 20) { let best: Placed | null = null, d = 0.62; for (const p of stars) { const e = Math.hypot(p.x - mx, p.y - my); if (e < d) { d = e; best = p; } } if (best) return { idea: best }; }
    const edge = 12 / k.view.scale, topic = regions.filter((r) => Math.abs(r.x - mx) < r.w + edge && my > r.y - r.h - 1 - edge && my < r.y + r.h + edge).sort((a, b) => Math.hypot(a.x - mx, a.y - my) - Math.hypot(b.x - mx, b.y - my))[0];
    return { topic };
  };
  const tap = (sx: number, sy: number) => {
    const k = sky.current!, it = under(sx, sy);
    if (it.idea) { if (it.idea.id === pick.current) go(`/idea/${it.idea.id}`); else choose(it.idea.id); return; }
    if (pick.current) { choose(null); return; }
    if (it.topic) k.fly(around({ x: it.topic.x, y: it.topic.y - 0.5, r: Math.max(it.topic.w, it.topic.h + 0.5) }, k.box, room(), 120));
  };

  useEffect(() => {
    const el = canvas.current!, on = new Map<number, { x: number; y: number }>(); let moved = 0, trail: { x: number; y: number; t: number }[] = [], pinch: { d: number; scale: number } | null = null;
    const local = (e: PointerEvent | WheelEvent) => { const r = el.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const limits = (scale: number) => { const k = sky.current!; return Math.min(Math.min(k.box.w, k.box.h) * 0.9, Math.max(whole().scale * 0.7, scale)); };
    const down = (e: PointerEvent) => { if (e.button) return; el.setPointerCapture(e.pointerId); const k = sky.current!; k.hold(); on.set(e.pointerId, local(e)); if (on.size === 1) { moved = 0; trail = []; } if (on.size === 2) { const [a, b] = [...on.values()]; pinch = { d: Math.hypot(a!.x - b!.x, a!.y - b!.y), scale: k.view.scale }; moved = 99; } };
    const move = (e: PointerEvent) => {
      const k = sky.current!, p = local(e), was = on.get(e.pointerId);
      if (!was) { if (e.pointerType === 'mouse') { const id = under(p.x, p.y).idea?.id ?? null; el.style.cursor = id || under(p.x, p.y).topic ? 'pointer' : 'grab'; if (id !== hover.current) { hover.current = id; k.look(k.view); } } return; }
      if (on.size === 1) { moved += Math.hypot(p.x - was.x, p.y - was.y); if (moved > 6) { k.look({ ...k.view, x: k.view.x - (p.x - was.x) / k.view.scale, y: k.view.y - (p.y - was.y) / k.view.scale }); trail.push({ ...p, t: e.timeStamp }); if (trail.length > 8) trail.shift(); } on.set(e.pointerId, p); return; }
      const before = [...on.values()], mid = (q: { x: number; y: number }[]) => ({ x: (q[0]!.x + q[1]!.x) / 2, y: (q[0]!.y + q[1]!.y) / 2 }), m0 = mid(before); on.set(e.pointerId, p); const after = [...on.values()], m1 = mid(after);
      const scale = limits((pinch!.scale * Math.hypot(after[0]!.x - after[1]!.x, after[0]!.y - after[1]!.y)) / pinch!.d), v = { ...k.view, x: k.view.x - (m1.x - m0.x) / k.view.scale, y: k.view.y - (m1.y - m0.y) / k.view.scale }; k.look(zoomAt(v, k.box, m1.x, m1.y, scale));
    };
    const up = (e: PointerEvent) => {
      if (!on.delete(e.pointerId)) return; const k = sky.current!; if (on.size) { pinch = null; trail = []; return; }
      if (moved <= 6 && e.type === 'pointerup') { const p = local(e); tap(p.x, p.y); return; }
      const a = trail[0], b = trail.at(-1); if (a && b && b.t > a.t && e.timeStamp - b.t < 60) k.throw((b.x - a.x) / (b.t - a.t), (b.y - a.y) / (b.t - a.t));
    };
    // A mouse wheel zooms. Two fingers on a trackpad move the map, and a pinch zooms. The first event decides for the whole gesture:
    // browsers report a trackpad's movement three times over in the older field, and a wheel's in its own steps.
    let last = 0, mouse = false;
    const wheel = (e: WheelEvent) => {
      e.preventDefault(); const k = sky.current!, p = local(e), notch = (e as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY ?? 0; 
      if (e.timeStamp - last > 160) mouse = e.deltaMode !== 0 || (!e.deltaX && notch !== 0 && Math.abs(Math.abs(notch) - Math.abs(e.deltaY) * 3) > 2); last = e.timeStamp;
      if (e.ctrlKey) k.look(zoomAt(k.view, k.box, p.x, p.y, limits(k.view.scale * Math.exp(-e.deltaY * 0.011))));
      else if (mouse) k.step(p.x, p.y, (scale) => limits(scale * Math.exp(-Math.sign(e.deltaY) * Math.min(3, Math.max(1, Math.abs(notch) / 120)) * 0.26)));
      else k.look({ ...k.view, x: k.view.x + e.deltaX / k.view.scale, y: k.view.y + e.deltaY / k.view.scale });
    };
    const leave = () => { if (hover.current) { hover.current = null; sky.current?.look(sky.current.view); } };
    el.addEventListener('pointerdown', down); el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up); el.addEventListener('wheel', wheel, { passive: false }); el.addEventListener('pointerleave', leave);
    return () => { el.removeEventListener('pointerdown', down); el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); el.removeEventListener('wheel', wheel); el.removeEventListener('pointerleave', leave); };
  }, []);

  /** Arrows walk from idea to idea. Enter opens one, Escape steps back out. */
  const walk = (dx: number, dy: number) => {
    const k = sky.current!, from = pick.current ? latest.current.byId.get(pick.current)! : { x: k.view.x - dx * 0.01, y: k.view.y - dy * 0.01, id: '' }; let best: Placed | null = null, cost = Infinity;
    for (const p of latest.current.stars) { if (p.id === from.id) continue; const ax = p.x - from.x, ay = p.y - from.y, along = ax * dx + ay * dy, off = Math.abs(ax * dy - ay * dx); if (pick.current && (along <= 0.05 || off > along * 1.8)) continue; const c = pick.current ? along + off * 2 : Math.hypot(ax, ay); if (c < cost) { cost = c; best = p; } }
    if (best) choose(best.id);
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input,textarea,[role=menu],[role=dialog]')) { if (e.key !== 'Escape') return; } if (e.metaKey || e.ctrlKey || e.altKey) return;
      const way = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[e.key];
      if (way) { e.preventDefault(); walk(...way); } else if (e.key === 'Enter' && pick.current && !(e.target as HTMLElement).closest('a,button')) go(`/idea/${pick.current}`); else if (e.key === 'Escape') { if (time.x) time.go(0); else back(); }
    };
    addEventListener('keydown', key); return () => removeEventListener('keydown', key);
  });

  const all = topics.reduce((n, t) => n + t.ideas.length, 0), count = useMemo(() => counter(memoriesOf(topics.flatMap((t) => t.ideas)), at), [library]), of = `${count(when).toLocaleString()} of ${all.toLocaleString()}`, said = x > 0 ? `${of} ${ahead(daysAt(x))}` : `You know ${of}`, one = chosen ? byId.get(chosen) : undefined;
  return <main className={s.map}>
    <h1 className="sr">Map</h1>
    <canvas ref={canvas} className={s.sky} aria-label="Everything you want to know, by how it belongs together. Arrow keys move between ideas." role="img" />
    <div ref={words} className={s.words} aria-hidden />
    <div className={s.top} /><Nav back="/library" />
    <div ref={foot} className={s.foot} data-ink={one?.ink} data-card={!!one}>
      {!library && error ? <Trouble error={error} /> : one ? <Card key={one.id} star={one} byId={byId} choose={choose} /> : all > 0 && <><p className={s.say}>{said}</p><Scale time={time} said={() => said} /></>}
    </div>
  </main>;
}

const SAYS = { needs: 'Comes first', like: 'Easily mixed up', needed_by: 'Builds on this' } as const, ORDER = Object.keys(SAYS);
function Card({ star, byId, choose }: { star: Placed; byId: Map<string, Placed>; choose(id: string | null): void }) {
  const { data } = useGet('idea', { id: star.id }), near = (data?.id === star.id ? data.near : []).filter((n) => byId.has(n.idea.id)).sort((a, b) => ORDER.indexOf(a.how) - ORDER.indexOf(b.how)).slice(0, 6);
  return <section className={s.card} aria-live="polite">
    <header><h2>{star.title}</h2><IconButton icon="close" label="Close" onClick={() => choose(null)} /></header>
    <p className={s.claim}>{data?.id === star.id ? data.claim : ' '}</p>
    {near.length > 0 && <ul className={s.near}>{near.map((n) => <li key={n.idea.id + n.how}><button type="button" onClick={() => choose(n.idea.id)}><Grains of={n.idea} ink={byId.get(n.idea.id)!.ink} size={40} pale={!n.idea.memory} hold={byId.get(n.idea.id)!.hold} /><span>{n.idea.title}<small>{SAYS[n.how]}</small></span></button></li>)}</ul>}
    <Link href={`/idea/${star.id}`} asChild><Button size="small">Open</Button></Link>
  </section>;
}
