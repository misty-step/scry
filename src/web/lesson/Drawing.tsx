import { useReducedMotion } from 'motion/react';
import { Fragment, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, type CSSProperties, type Ref } from 'react';
import { pen, read, settle, SIDE, transformOf, type Part } from '../../shared/lesson';
import type { LessonStep } from '../../shared/types';
import s from './drawing.module.css';
import { lead, pose, turnsOf } from './glide';
import { Stage } from './stage';
import { TILE, tone } from './tone';

/** Reads every drawing of a lesson once, and puts its labels where they can be read. A step without one is empty. */
export const drawings = (steps: LessonStep[]): Part[][] => settle(steps.map((x) => (x.svg ? read(x.svg).parts : [])));

/** The two engraved tones, as patterns, and a finer cut of each for a large drawing. They are named for this one sheet, because names are shared by the whole page. */
function Tones({ id }: { id: string }) {
  return <defs>{TONES.map((k) => <Fragment key={k}>
    <pattern id={`${id}${k}`} width={TILE} height={TILE} patternUnits="userSpaceOnUse">
      <rect width={TILE} height={TILE} style={{ fill: 'var(--paper)' }} />
      {tone().map(({ d, size }) => <path key={size} d={d} className={s.dots} style={{ stroke: k === 'soft' ? 'var(--ink)' : 'var(--spot)', strokeWidth: size }} />)}
    </pattern>
    <pattern id={`${id}${k}-fine`} href={`#${id}${k}`} patternTransform="scale(.8)" />
  </Fragment>)}</defs>;
}
const TONES = ['soft', 'tint'] as const;
/** Where the stylesheet finds them. */
const tones = (id: string) => Object.fromEntries(TONES.flatMap((k) => [[`--${k}`, `url(#${id}${k})`], [`--${k}-fine`, `url(#${id}${k}-fine)`]])) as CSSProperties;

export interface DrawingHandle { /** A finger has carried the scene this far towards another drawing. */ lean(to: Part[], u: number): void; /** It let go: go there at this speed, in ways of the whole per millisecond. */ go(to: Part[], speed: number): void }
/** A drawing that becomes the next one when `parts` change. */
export function Drawing({ parts, ref }: { parts: Part[]; ref?: Ref<DrawingHandle> }) {
  const svg = useRef<SVGSVGElement>(null), stage = useRef<Stage>(null), id = useId(), calm = useReducedMotion() ?? false;
  useLayoutEffect(() => { const it = (stage.current = new Stage(svg.current!, calm)); return () => { it.stop(); stage.current = null; }; }, [id, calm]);
  const begun = useRef<Stage>(null);
  useLayoutEffect(() => { const it = stage.current!; it.show(parts, begun.current === it ? 'glide' : 'draw'); begun.current = it; }, [parts, calm]);
  useImperativeHandle(ref, () => ({ lean: (to, u) => stage.current?.lean(to, u), go: (to, speed) => stage.current?.show(to, 'glide', speed) }), []);
  return <div className={s.room}><svg ref={svg} className={s.sheet} style={tones(id)} viewBox={`0 0 ${SIDE} ${SIDE}`} aria-hidden><Tones id={id} /></svg></div>;
}

/** The same drawing, not moving, for a page that is read. */
export function StillDrawing({ svg, alt }: { svg: string; alt: string }) {
  const id = useId(), parts = useMemo(() => settle([read(svg).parts])[0]!, [svg]);
  return <div className={s.room}><svg className={s.sheet} style={tones(id)} viewBox={`0 0 ${SIDE} ${SIDE}`} role="img" aria-label={alt}><Tones id={id} />{parts.map((p) => {
    const at = pose(p), i = lead(at.how), { fill, line, thin, dash } = p.paint, flow = p.motion === 'flow', set = (on: boolean) => (on ? '' : undefined);
    return <g key={p.key} transform={`${transformOf(turnsOf(at))}translate(${at.n[i]} ${at.n[i + 1]})`}>{p.ops === 'T'
      ? <text data-fill={fill} data-label={set(!p.big)} data-word={set(p.big)} textAnchor={p.anchor}>{p.words}</text>
      : <path d={pen(p.ops, at.n.slice(i + 2))} data-fill={fill} data-line={line} data-thin={set(thin)} data-dash={set(dash && !flow)} data-flow={set(flow)} />}</g>;
  })}</svg></div>;
}
