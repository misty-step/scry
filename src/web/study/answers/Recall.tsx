import { useEffect, useRef } from 'react';
import { isTouch } from '../../lib/look';
import { Mic } from '../../talk/Mic';
import { Say, type SayHandle } from '../../ui/Say';
import { useDraft } from '../draft';
import s from '../study.module.css';
import type { Kind } from './kind';

/** Say it or type it, in your own words. */
export function Recall({ q, it, v, told, level, about }: Kind<'recall'>) {
  const [text, setText, clear] = useDraft(q.id), box = useRef<SayHandle>(null), busy = v.phase === 'judging';
  // A second try starts from what they wrote. On a phone the keyboard waits for a tap.
  useEffect(() => { if (!told && !busy && !isTouch()) box.current?.focus(); }, [told, busy]);
  if (told) return null;
  const send = (said: string, how: 'typed' | 'spoken') => { clear(); it.answer({ text: said, how }); };
  return <div className={s.main}><Say ref={box} value={text} onChange={setText} disabled={busy} placeholder={'Your answer'} label={`${q.prompt} Your answer`} onSend={() => send(text, 'typed')} mic={<Mic onText={(t) => { setText(t); send(t, 'spoken'); }} about={about} disabled={busy} level={level} />} /></div>;
}
