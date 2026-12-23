import { useEffect, useRef } from 'react';
import { plain, type JudgedPiece } from '../../../shared/judge';
import { isTouch } from '../../lib/look';
import { Mic } from '../../talk/Mic';
import { Say, type SayHandle } from '../../ui/Say';
import { useDraft } from '../draft';
import { textSize } from '../fit';
import s from '../study.module.css';
import c from './answers.module.css';
import type { Kind } from './kind';

const wordsOf = (text: string) => plain(text.replace(/x[\s-]?ray/gi, 'xray')).split(' ').filter(Boolean);
/** The word large, letter by letter. Each letter takes its word as it is typed. Afterwards it shows the right one, and only what was missed is marked. */
export function Spell({ q, body, it, v, told, level, about }: Kind<'spell'>) {
  const [text, setText, clear] = useDraft(q.id), box = useRef<SayHandle>(null), n = body.units.length, most = Math.max(2, Math.floor(5 / textSize())), across = Math.ceil(n / Math.ceil(n / most)), said = wordsOf(told ? told.reply.text : text), begun = said.length > 0 || !!told;
  useEffect(() => { if (!told && !isTouch()) box.current?.focus(); }, [told]);
  const send = (t: string, how: 'typed' | 'spoken') => { clear(); it.answer({ text: t, how }); }, at = /\s$/.test(text) ? said.length : Math.max(0, said.length - 1);
  return <>
    <ol className={`${s.part} ${c.letters}`} style={{ gridTemplateColumns: `repeat(${across}, minmax(0, 1fr))` }}>{body.units.map((u, i) => {
      // What they gave for this letter, lined up by the judge: a word left out does not push the rest along.
      const part = told?.judged.parts[i] as JudgedPiece | undefined, got = part?.got, theirs = part?.said;
      return <li key={i} data-now={!told && begun && i === at || undefined} data-missed={(told && told.reply.how !== 'gave_up' && got !== 'yes') || undefined}><b>{u.unit}</b>
        <span>{told ? <i>{u.says}</i> : (said[i] ?? ' ')}</span>
        {told && <small>{theirs ?? ' '}<span className="sr">{got === 'yes' ? 'right' : theirs ? 'is what you said' : 'missing'}</span></small>}
      </li>;
    })}</ol>
    {!told && <div className={s.main}><Say ref={box} value={text} onChange={setText} disabled={v.phase === 'judging'} placeholder="A word for each letter" label={`${q.prompt} ${body.units.map((u) => u.unit).join(' ')}`} onSend={() => send(text, 'typed')} mic={<Mic onText={(t) => send(t, 'spoken')} about={about} level={level} />} /></div>}
  </>;
}
