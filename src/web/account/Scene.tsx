import { useEffect, useRef, useState } from 'react';
import type { Ink } from '../../shared/types';
import { GrainField } from '../grains/field';
import { engrave } from '../grains/glyph';
import { readGrains, seedOf, type GrainSet } from '../grains/set';
import { at } from '../lib/mount';
import { inksOf, useMode } from '../lib/look';
import s from './signin.module.css';

/** Pictures anyone may see, before there is a library to show. Why the sky is blue: an eye, light through glass, a runner, a child under a dome. */
const PICTURES: [name: string, ink: Ink][] = [['4', 'vermilion'], ['0', 'ultramarine'], ['6', 'viridian'], ['3', 'vermilion']];
const got = new Map<string, Promise<GrainSet | null>>();
const picture = (name: string) => { let p = got.get(name); if (!p) got.set(name, (p = fetch(at('starters/blue-sky/' + name)).then(async (r) => (r.ok ? readGrains(await r.arrayBuffer(), Infinity, seedOf(name)) : null)).catch(() => null))); return p; };
/** Six digits in two rows, large enough to read across a room. */
const numerals = (code: string) => engrave('code' + code, 5200, (c, size) => {
  c.font = `700 ${size * 0.44}px Redaction, serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText(code.slice(0, 3), size / 2, size * 0.31); c.fillText(code.slice(3), size / 2, size * 0.72);
}, { even: true });

const REST = 2600, FADE = 13_000, LAST = 0.03;
/**
 * What Scry is, without words: a picture lets go a little at a time, the way a memory does, and comes back when you do something about it.
 * hold: the least that is in place while someone types · null: nobody is doing anything, so it goes on letting go
 */
export function Scene({ hold, busy = false, code = null }: { hold: number | null; busy?: boolean; code?: string | null }) {
  const room = useRef<HTMLDivElement>(null), field = useRef<GrainField>(null), mode = useMode(), [n, next] = useState(0), left = useRef(0), idle = hold === null;
  useEffect(() => {
    const el = document.createElement('canvas'); el.style.cssText = 'position:absolute;inset:0;width:100%;height:100%'; const area = room.current!; area.appendChild(el);
    const f = (field.current = new GrainField(el, 1.1)), move = (e: PointerEvent) => f.poke(e.clientX, e.clientY), leave = () => f.unpoke();
    area.addEventListener('pointerdown', move); area.addEventListener('pointermove', move); area.addEventListener('pointerleave', leave); area.addEventListener('pointerup', leave); area.addEventListener('pointercancel', leave);
    return () => { f.stop(); el.remove(); area.replaceChildren(); field.current = null; };
  }, []);
  const [name, ink] = PICTURES[n % PICTURES.length]!;
  useEffect(() => {
    let live = true; void (code ? document.fonts.load('700 40px Redaction').then(() => numerals(code), () => numerals(code)) : picture(`${name}.${mode}`)).then((set) => { if (live && set) { field.current?.colour(inksOf(ink)); field.current?.show(set, code ?? name); } });
    if (!code) void picture(`${PICTURES[(n + 1) % PICTURES.length]![0]}.${mode}`);
    return () => { live = false; };
  }, [name, ink, mode, code]);
  useEffect(() => {
    const f = field.current!, calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!idle || calm) { const since = Date.now() - left.current - REST, t = Math.min(1, Math.max(0, since / FADE)), now = left.current ? 1 - (1 - LAST) * (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2) : 0; f.hold(idle ? 1 : Math.max(hold, now), code ? 900 : 700); return; }
    f.hold(1, 1500); left.current = Date.now();
    const go = setTimeout(() => f.hold(LAST, FADE), REST), on = setTimeout(() => next((x) => x + 1), REST + FADE + 200);
    return () => { clearTimeout(go); clearTimeout(on); };
  }, [idle, hold, n, code]);
  useEffect(() => { field.current?.judging(busy); }, [busy]);
  return <div ref={room} aria-hidden className={s.scene} />;
}
