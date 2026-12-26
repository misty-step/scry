import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Rich } from '../../ui/Rich';
import { isStill, useKeys } from '../keys';
import { Mark } from '../Mark';
import s from '../study.module.css';
import c from './answers.module.css';
import { Done } from './Done';
import type { Kind } from './kind';
import { orderOf, useRows } from './rows';

/** Tap them in order and each takes its number. Nothing moves while they think; afterwards every row glides to where it belonged. */
export function Order({ q, body, it, v, told }: Kind<'order'>) {
  const n = body.items.length, shown = useMemo(() => orderOf(n, q, v.step), [q, v.step?.key]), [given, setGiven] = useState<number[]>([]), list = useRef<HTMLUListElement>(null);
  const tap = (i: number) => setGiven((g) => {
    if (g.includes(i)) return (g.length === n ? g.slice(0, i === g[n - 1] ? n - 2 : n - 1) : g).filter((x) => x !== i);      // the last one filled itself in, so it lets go by itself too
    const now = [...g, i]; return now.length === n - 1 ? [...now, shown.find((x) => !now.includes(x))!] : now;
  });
  const said = told && told.reply.how !== 'gave_up' ? told.reply.pick! : null, order = told ? body.items.map((_, i) => i) : shown;
  useGlide(list, !!told); useRows(list, !told);
  useKeys(told ? {} : { ...Object.fromEntries(shown.map((i, k) => [String(k + 1), () => tap(i)])), Escape: () => setGiven((g) => (g.length === n ? g.slice(0, n - 2) : g.slice(0, -1))) });
  return <>
    <ul ref={list} className={`${s.part} ${c.list}`}>{order.map((i) => {
      const place = told ? i : given.indexOf(i), theirs = said ? said.indexOf(i) : -1, right = theirs === i;
      return <li key={i} data-key={i}><button type="button" className={c.row} data-is={said ? (right ? 'right' : 'mine') : undefined} aria-disabled={!!told || undefined} aria-pressed={told ? undefined : place >= 0} onClick={() => { if (!told) tap(i); }}>
        <span className={c.place} data-set={place >= 0 || undefined}>{place >= 0 ? place + 1 : ''}</span><span className={c.says}><Rich text={body.items[i]!} noLinks /></span>
        {said && !right && <small className={c.was}>You said {theirs + 1}</small>}{said && <Mark is={right ? 'right' : 'miss'} />}
      </button></li>;
    })}</ul>
    {!told && <Done ready={given.length === n} send={() => it.answer({ how: 'ordered', pick: given, text: given.map((i) => body.items[i]).join(', ') })} />}
  </>;
}

/** When rows change places, each slides from where it was. */
function useGlide(list: React.RefObject<HTMLUListElement | null>, now: boolean) {
  const was = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const rows = [...(list.current?.children ?? [])] as HTMLElement[], still = isStill();
    for (const row of rows) { const top = row.offsetTop, key = row.dataset.key!, by = (was.current.get(key) ?? top) - top; was.current.set(key, top); if (by && !still) row.animate([{ transform: `translateY(${by}px)` }, { transform: 'none' }], { duration: 300, easing: 'cubic-bezier(.77, 0, .175, 1)' }); }
  }, [now]);
}
