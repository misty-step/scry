import { useEffect, useMemo, useRef, useState } from 'react';
import { bare } from '../../../shared/rich';
import { Rich } from '../../ui/Rich';
import { useKeys } from '../keys';
import { Mark } from '../Mark';
import s from '../study.module.css';
import c from './answers.module.css';
import type { Kind } from './kind';
import { orderOf, useRows } from './rows';

/** The options stay exactly where they are. Afterwards a tick marks the right one and an empty ring theirs. */
export function Choose({ q, body, it, v, told }: Kind<'choose'>) {
  const order = useMemo(() => orderOf(body.options.length, q, v.step), [q, v.step?.key]);
  // A guess before a lesson is marked here and goes no further: the lesson explains it.
  const [guess, setGuess] = useState<number | null>(null), mine = told ? told.reply.pick?.[0] : guess, shown = !!told || guess !== null;
  const onwards = () => it.teach(guess === body.right);
  useEffect(() => { if (guess === null || v.phase !== 'guess') return; const id = setTimeout(onwards, 1300); return () => clearTimeout(id); }, [guess, v.phase]);
  const list = useRef<HTMLUListElement>(null); useRows(list, !shown);
  const pick = (i: number) => { if (shown) return; if (v.phase === 'guess') setGuess(i); else it.answer({ how: 'chosen', pick: [i], text: body.options[i]!.text }); };
  useKeys({ ...Object.fromEntries(order.map((i, n) => [String(n + 1), () => pick(i)])), ...(guess !== null && v.phase === 'guess' ? { Enter: onwards, ' ': onwards } : {}) });
  return <>
    <ul ref={list} className={`${s.part} ${c.list}`} onClick={guess !== null && v.phase === 'guess' ? onwards : undefined}>{order.map((i, n) => {
      const is = !shown ? undefined : i === body.right ? 'right' : i === mine ? 'mine' : 'other';
      return <li key={i} data-key={i}><button type="button" className={c.row} data-is={is} aria-disabled={shown || undefined} onClick={() => pick(i)}>
        <kbd className={c.key}>{n + 1}</kbd><span className={c.says}><Rich text={body.options[i]!.text} noLinks /></span>
        {is === 'right' && <><Mark is="right" /><span className="sr">, the right one</span></>}{is === 'mine' && <><small className={c.was}>You chose this</small><Mark is="miss" /></>}
      </button></li>;
    })}</ul>
    {!told && <div className={s.main} aria-hidden />}
    {v.phase === 'guess' && <p className="sr" role="status">{guess === null ? '' : guess === body.right ? 'Right.' : `Not yet. ${bare(body.options[body.right]!.text)}`}</p>}
  </>;
}
