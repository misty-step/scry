import { useSyncExternalStore } from 'react';
import type { Ink } from '../../shared/types';

const dark = matchMedia('(prefers-color-scheme: dark)');
const isDark = () => { const c = document.documentElement.classList; return c.contains('dark') || (dark.matches && !c.contains('light')); };
const watch = (f: () => void) => { dark.addEventListener('change', f); return () => dark.removeEventListener('change', f); };
/** glow on a dark page, ink on a light one. Pictures are drawn differently for each. */
export const useMode = (): 'ink' | 'glow' => (useSyncExternalStore(watch, isDark) ? 'glow' : 'ink');
/** The colours of a topic right now, read from the tokens. */
export const inksOf = (ink: Ink | undefined) => { const s = getComputedStyle(document.documentElement); return { ink: s.getPropertyValue('--ink').trim(), spot: s.getPropertyValue('--' + (ink ?? 'vermilion')).trim() }; };
/** Titles break up as an idea or topic is forgotten. Only for titles in the library. */
export const fade = (recall: number): string => `var(--fade-${recall > 0.88 ? 0 : recall > 0.8 ? 1 : recall > 0.7 ? 2 : recall > 0.55 ? 3 : recall > 0.4 ? 4 : 5})`;
export const isTouch = () => matchMedia('(pointer: coarse)').matches;
