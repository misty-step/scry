import { useEffect, useRef, type RefObject } from 'react';
import type { IdeaCard, Ink } from '../../shared/types';
import { inksOf, useMode } from '../lib/look';
import { GrainField, type Focus } from './field';
import { glyphGrains } from './glyph';
import { landGrains } from './land';
import { grains } from './load';
import { seedOf, type GrainSet } from './set';
import { forget, paint } from './tiles';

export type Drawn = Pick<IdeaCard, 'id' | 'picture' | 'glyph'> & Partial<Pick<IdeaCard, 'kind' | 'title' | 'where'>>;
/** The picture; without one, a place on its map, or a letter. */
export async function setOf(it: Drawn, mode: 'ink' | 'glow', n: number): Promise<GrainSet> {
  const set = it.picture ? await grains(it.picture, mode, n) : null;
  if (set) return set;
  const land = it.kind === 'place' && it.title ? await landGrains(it.title, n > 3000 ? 5200 : n, it.where) : null;
  if (land) return land;
  await document.fonts.load('700 40px Redaction').catch(() => {});
  return glyphGrains(it.glyph, n > 3000 ? 5200 : n);
}

/**
 * The one living picture on a screen. Its canvas fills the nearest positioned parent; the picture sits over `slot`, wherever that moves.
 * `hold` is the share of grains in place: 0 dust, 1 whole.
 */
export function Picture({ of, ink, hold, judging = false, focus = null, slot, ms = 900, alt = '', level }: { of: Drawn | null; ink?: Ink; hold: number; judging?: boolean; focus?: Focus | null; slot: RefObject<HTMLElement | null>; ms?: number; alt?: string; /** How loud a voice is right now, 0 to 1. The dust swells with it. */ level?: RefObject<number> }) {
  const room = useRef<HTMLDivElement>(null), field = useRef<GrainField>(null), mode = useMode();
  useEffect(() => {
    // Each field gets a canvas of its own: a drawing context cannot be started twice on one.
    const el = document.createElement('canvas'); el.style.cssText = 'position:absolute;inset:0;width:100%;height:100%'; room.current!.appendChild(el);
    const f = (field.current = new GrainField(el));
    const seat = () => { const s = slot.current?.getBoundingClientRect(), c = el.getBoundingClientRect(); if (s && s.width && s.height) f.place({ x: s.left + s.width / 2 - c.left, y: s.top + s.height / 2 - c.top, side: Math.min(s.width, s.height) * 0.94, w: s.width, h: s.height }); };
    const watch = new ResizeObserver(seat); watch.observe(el); if (slot.current) watch.observe(slot.current); seat();
    const move = (e: PointerEvent) => { if (e.pointerType === 'mouse' || e.buttons) f.poke(e.clientX, e.clientY); }, leave = () => f.unpoke(), area = room.current!.parentElement!;
    area.addEventListener('pointermove', move); area.addEventListener('pointerleave', leave); area.addEventListener('pointerup', leave);
    return () => { watch.disconnect(); area.removeEventListener('pointermove', move); area.removeEventListener('pointerleave', leave); area.removeEventListener('pointerup', leave); f.stop(); el.remove(); field.current = null; };
  }, [slot]);
  useEffect(() => { field.current?.colour(inksOf(ink)); }, [ink, mode]);
  const id = of?.id, picture = of?.picture, glyph = of?.glyph, kind = of?.kind, title = of?.title, where = of?.where;
  useEffect(() => {
    if (!id) { field.current?.show(null); return; }
    let live = true; void setOf({ id, picture: picture ?? null, glyph: glyph ?? '', kind, title, where }, mode, 11_000).then((set) => { if (live) field.current?.show(set, id); });
    return () => { live = false; };
  }, [id, picture, glyph, kind, title, where?.in, mode]);
  useEffect(() => { field.current?.hold(hold, ms); }, [hold, ms, id]);
  useEffect(() => { field.current?.judging(judging); }, [judging]);
  useEffect(() => { field.current?.focus(focus); }, [focus]);
  useEffect(() => { field.current?.listen(level ?? null); return () => field.current?.listen(null); }, [level]);
  return <div ref={room} role="img" aria-label={(hold > 0.5 && (alt || title)) || 'Hidden until you answer'} style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }} />;
}
/** Have the next pictures ready before they are needed. */
export const preload = (list: Drawn[], mode: 'ink' | 'glow') => { for (const it of list) if (it.picture) void grains(it.picture, mode); };

/** A small, still picture. Drawn only once it is near the screen. `pale` is for an idea not learned yet: whole, but faint. */
export function Grains({ of, ink, hold = 1, pale = false, size, className }: { of: Drawn; ink?: Ink; hold?: number; pale?: boolean; size: number; className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null), mode = useMode(), set = useRef<GrainSet>(null), near = useRef(false), latest = useRef(hold); latest.current = hold;
  const draw = () => { if (set.current && canvas.current) paint({ canvas: canvas.current, set: set.current, hold: pale ? 1 : latest.current, inks: inksOf(ink), seed: seedOf(of.id) % 97 }); };
  useEffect(() => {
    const el = canvas.current!; let live = true;
    const get = () => void setOf(of, mode, size > 100 ? 2400 : 1400).then((s) => { if (live) { set.current = s; draw(); } });
    if (near.current) get();
    const watch = new IntersectionObserver(([e]) => { if (e!.isIntersecting) { near.current = true; get(); watch.disconnect(); } }, { rootMargin: '300px' });
    if (!near.current) watch.observe(el);
    return () => { live = false; watch.disconnect(); forget(el); };
  }, [of.id, of.picture, of.glyph, of.kind, of.title, of.where?.in, mode, size, ink]);
  useEffect(draw, [hold, pale]);
  return <canvas ref={canvas} aria-hidden className={className} style={{ width: size, height: size, display: 'block', opacity: pale ? 0.28 : 1 }} />;
}
