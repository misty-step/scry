import { useState } from 'react';
import type { LessonStep } from '../../shared/types';
import { at as home } from '../lib/mount';
import { filesOf } from './files';
import s from './lesson.module.css';

/**
 * Engravings of one scene, a moment apart. The next is laid over the last, so what stays where it was does not flicker. Day and night are two engravings: a negative
 * would turn faces inside out. Where there is none for the night, the one by day is shown as if a lamp stood over it, until the other has loaded.
 */
export function Scenes({ steps, at, alt = '', onReady }: { steps: LessonStep[]; at: number; alt?: string; /** This step's picture can be seen. */ onReady?(step: number): void }) {
  const [dark, setDark] = useState(() => steps.map((x) => !!filesOf(x).night)), ready = (i: number) => onReady?.(i);
  return <div className={s.scenes}><div>
    {steps.map((x, i) => {
      const { day, night } = filesOf(x), on = i === at || undefined, more = { 'data-on': on, alt: on ? alt : '', loading: 'lazy', draggable: false } as const; if (!day || Math.abs(i - at) > 1) return null;
      return [<img key={`${i}day`} className={night && dark[i] ? s.day : s.lamp} src={home(day)} onLoad={() => ready(i)} {...more} />,
        night && <img key={`${i}night`} className={s.night} src={home(night)} onLoad={() => { ready(i); if (!dark[i]) setDark((was) => steps.map((_, k) => k === i || !!was[k])); }} {...more} />];
    })}
  </div></div>;
}
