import type { RefObject } from 'react';
import { shuffled } from '../../../shared/judge';
import type { Question, Step } from '../../../shared/types';
import { useKeys } from '../keys';

/** The order things are shown and spoken in: the same for one asking, another the next time. */
export const orderOf = (n: number, q: Question, step: Step | null) => shuffled(n, q.id + step?.key);

/** Arrows walk through the rows of a list while there is something to pick. */
export function useRows(list: RefObject<HTMLElement | null>, live: boolean) {
  const step = (by: number) => () => { const rows = [...(list.current?.querySelectorAll<HTMLElement>('button') ?? [])], at = rows.indexOf(document.activeElement as HTMLElement); rows[at < 0 ? (by > 0 ? 0 : rows.length - 1) : (at + by + rows.length) % rows.length]?.focus(); };
  useKeys(live ? { ArrowDown: step(1), ArrowUp: step(-1) } : {});
}
