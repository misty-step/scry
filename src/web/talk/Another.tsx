import { useEffect, useState } from 'react';
import type { IdeaFull, Lesson as LessonData } from '../../shared/types';
import { Lesson } from '../lesson/Lesson';
import { Problem } from '../lib/api';
import { useGet } from '../lib/data';
import { outbox, useOnline } from '../lib/offline';
import { Icon } from '../ui/Icon';
import { Sheet } from '../ui/Sheet';
import s from './conversation.module.css';
import type { Bit } from './thread';

/** Its words are there within seconds. When nothing has come by now, nothing will. */
const LATE = 90_000;

/** The different explanation they asked for: promised first, and then here. Its drawings come while its words are being read. */
export function Another({ it, fail }: { it: Extract<Bit, { help: string }>; fail(e: Problem): void }) {
  const online = useOnline(), made = (d?: IdeaFull) => d?.lessons.find((l) => l.purpose === 'help' && !it.had.includes(l.id)), { data } = useGet('idea', { id: it.help, peek: true }, { every: (d) => (made(d) ? false : 2000) }), lesson = made(data);
  const [playing, play] = useState<{ lesson: LessonData; at: number } | null>(null);
  useEffect(() => { if (lesson || !online) return; const id = setTimeout(() => fail(new Problem('model', 'No other explanation came.')), LATE); return () => clearTimeout(id); }, [!lesson, online]);
  /** Once they have been through it, it need not come again before the next question. */
  const seen = () => { play(null); if (it.seen || !playing) return; it.seen = true; void outbox.post('learned', { idea: it.help, lesson: playing.lesson.id, took: Math.round(Math.min(3_600_000, performance.now() - playing.at)) }, { key: `helped:${playing.lesson.id}` }).done.catch(() => {}); };
  return <>
    <div role="status" className={s.another}>{lesson ? <button type="button" onClick={() => play({ lesson, at: performance.now() })}><Icon name="play" />Another way to see it</button>
      : <p className={s.words}>{online ? 'A different explanation is on its way. It comes before this is asked again.' : 'You are offline. A different explanation will be made as soon as you are back.'}</p>}</div>
    {data && <Sheet open={!!playing} onClose={() => play(null)} tall>{playing && <div className={s.lesson}><Lesson lesson={playing.lesson} idea={data} ink={data.topicRef.ink} text={data.text || data.claim} onDone={seen} done="Done" /></div>}</Sheet>}
  </>;
}
