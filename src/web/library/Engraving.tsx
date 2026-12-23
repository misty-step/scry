import { useEffect, useRef, type RefObject } from 'react';
import type { IdeaCard, Ink } from '../../shared/types';
import { setOf } from '../grains/Picture';
import { seedOf, type GrainSet } from '../grains/set';
import { forget, paint } from '../grains/tiles';
import { inksOf, useMode } from '../lib/look';
import { isStill } from '../study/keys';
import { edge } from './reading';
import s from './read.module.css';

const GRAINS = 11_000, GATHER = 1100;
/** Near enough to have its picture; far enough to give it back, because a phone has room for only so many large ones. */
const NEAR = '1600px';

/** A picture among words: large, still and whole. It comes together from dust the first time it is reached, and on a wide page the words run along its edge. */
export function Engraving({ i, ink, press }: { i: IdeaCard; ink: Ink; /** The page is about to be printed: be ready, in black on white. */ press: Promise<unknown>[] | null }) {
  const box = useRef<HTMLElement>(null), canvas = useRef<HTMLCanvasElement>(null), screen = useMode(), mode = press ? 'ink' : screen, there = useRef(false);
  useEffect(() => {
    const el = canvas.current!, room = box.current!; let live = true, set: GrainSet | null = null, frame = 0, seen = false;
    const draw = (hold: number) => { if (set) paint({ canvas: el, set, hold, inks: inksOf(ink), seed: seedOf(i.id) % 97 }); };
    const gather = () => { there.current = true; if (isStill()) return draw(1); let from = 0; const step = (t: number) => { from ||= t; const k = Math.min(1, (t - from) / GATHER); draw(1 - Math.pow(1 - k, 3)); if (k < 1 && live) frame = requestAnimationFrame(step); }; frame = requestAnimationFrame(step); };
    const have = async () => { set ??= await setOf(i, mode, GRAINS); if (!live) return; run(room, set); if (there.current || press) draw(1); else if (seen) gather(); };
    if (press) { press.push(have().then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))); return () => { live = false; forget(el); }; }
    const comes = new IntersectionObserver(([e]) => { seen = e!.isIntersecting; if (seen && set && !there.current) gather(); }, { threshold: 0.3 }), nears = new IntersectionObserver(([e]) => { if (e!.isIntersecting) void have(); else { cancelAnimationFrame(frame); forget(el); el.width = el.height = 0; } }, { rootMargin: NEAR });
    comes.observe(room); nears.observe(room); return () => { live = false; comes.disconnect(); nears.disconnect(); cancelAnimationFrame(frame); forget(el); };
  }, [i.id, i.picture, i.glyph, ink, mode, press]);
  return <figure ref={box as RefObject<HTMLElement>} className={s.engraving} role="img" aria-label={i.alt || i.title}><canvas ref={canvas} width={0} height={0} aria-hidden /></figure>;
}
/** Words run along the picture itself, not along the square it is on. */
function run(room: HTMLElement, set: GrainSet) {
  const xs = edge(set.at), at = (v: number) => `${(3 + v * 94).toFixed(1)}%`;
  room.style.shapeOutside = `polygon(100% 0, ${xs.flatMap((x, r) => [`${at(x)} ${at(r / xs.length)}`, `${at(x)} ${at((r + 1) / xs.length)}`]).join(', ')}, 100% 100%)`;
}
