import { createContext, use, useEffect, useLayoutEffect, useRef, type RefObject, useSyncExternalStore } from 'react';
import type { IdeaCard, Ink, Memory } from '../../shared/types';
import type { Drawn } from '../grains/Picture';
import { fade, useMode } from '../lib/look';
import { memoriesOf, strength, type Time } from './time';
import { PALE, type Wall } from './wall';
import s from './tile.module.css';

export const OnWall = createContext<Wall | null>(null);
/** Where the time slider is, for the few things that are drawn anew on every frame. */
export const useX = (time: Time) => useSyncExternalStore((f) => time.follow(f), () => time.x);

/** One small picture on the wall. `of: null` is dust that keeps turning, where the next idea will form. */
export function Tile({ of, memory = null, ink, side, pale = false, forms = false }: { of: Drawn | null; memory?: Memory | null; ink: Ink; side: number; pale?: boolean; forms?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null), wall = use(OnWall)!, mode = useMode();
  useEffect(() => { wall.hang(canvas.current!, { of: of && { id: of.id, picture: of.picture, glyph: of.glyph, kind: of.kind, title: of.title, where: of.where }, memory, ink, mode, side, pale, forms }); }, [wall, of?.id, of?.picture, of?.glyph, of?.kind, of?.title, of?.where?.in, memory, ink, mode, side, pale, forms]);
  useEffect(() => { const el = canvas.current!; return () => wall.take(el); }, [wall]);
  return <canvas ref={canvas} className={s.tile} aria-hidden width={0} height={0} style={{ width: side, height: side, opacity: pale ? PALE : 1 }} />;
}

/** A title that breaks up as its ideas are forgotten, and with the time slider. */
export function useFading(title: RefObject<HTMLElement | null>, ideas: IdeaCard[]) {
  const wall = use(OnWall);
  useLayoutEffect(() => {
    const el = title.current!, memories = memoriesOf(ideas); let near = !wall, shown = '';
    // Other letters mean that the page is laid out again, so no two titles change in one frame.
    const set = () => { const as = fade(strength(memories, wall ? wall.when : Date.now())); if (as !== shown && (!shown || !wall || wall.spare())) el.style.fontFamily = shown = as; };
    set(); if (!wall) return;
    const off = wall.follow(() => { if (near) set(); }), away = wall.watch(el.closest('[data-room]') ?? el, (n) => { near = n; if (n) set(); });
    return () => { off(); away(); };
  }, [wall, ideas, title]);
}
