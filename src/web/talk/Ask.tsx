import { useEffect, useRef, useState } from 'react';
import { Grains } from '../grains/Picture';
import { call, Problem } from '../lib/api';
import { useGet } from '../lib/data';
import { isTouch } from '../lib/look';
import { outbox } from '../lib/offline';
import { IconButton } from '../ui/Button';
import { Sheet } from '../ui/Sheet';
import s from './ask.module.css';
import { Box } from './Box';
import { Conversation } from './Conversation';
import { useKeyboard } from './hold-still';
import { LOST, openers } from './openers';
import { useThread, type About } from './thread';

/** A conversation about what is on screen, opened from Study after an answer. Closing it returns to exactly where they were. */
export function Ask({ open, onClose, about }: { open: boolean; onClose(): void; about: About }) {
  return <Sheet open={open} onClose={onClose} tall><Talk about={about} onClose={onClose} /></Sheet>;
}

function Talk({ about, onClose }: { about: About; onClose(): void }) {
  const thread = useThread(about), foot = useRef<HTMLDivElement>(null), { data } = useGet('idea', { id: about.idea!, peek: true }, { enabled: !!about.idea }), [touch] = useState(isTouch);
  const idea = data?.id === about.idea ? data : undefined, question = idea?.questions.find((q) => q.id === about.question), row = idea?.answers.find((a) => a.id === about.answer), said = row?.said.trim() ?? '';
  useKeyboard(foot); useEffect(() => () => thread.quiet(), [thread]);
  // They can see the answer already. Until the server has theirs, a question without it would be taken for one that is still open.
  const on = about.answer ? about : { topic: about.topic, idea: about.idea };

  /** Not one more sentence but a different lesson, made from what they said here and then. What is left of a plan may not stretch to a lesson: then Scry says it in words. */
  function lost() {
    const asked = thread.list.map((it) => it.message.say), words = [row?.prompt, said && `I said: ${said}`, ...asked].filter(Boolean).join('\n').slice(0, 500);
    const it = thread.add({ message: { say: LOST, about: on }, bits: [{ help: idea!.id, had: idea!.lessons.map((l) => l.id) }] });
    const make = { idea: idea!.id, kind: 'steps', purpose: 'help', about: words } as const, failed = (e: unknown) => thread.fail(it, e);
    // Only without a connection does it wait in line: a request that is refused there would hold up every answer behind it.
    call('make_lesson', make).catch((e: unknown) => { const code = e instanceof Problem && e.code; if (code === 'offline') outbox.post('make_lesson', make, { key: `help:${about.answer ?? about.question}:${it.key}` }).done.catch(failed); else if (code === 'plan') thread.again(it); else failed(e); });
  }
  return <div className={s.ask}>
    <IconButton className={s.close} icon="close" label="Close" onClick={onClose} />
    <div className={s.scroll}>
      <header className={s.about}>
        {idea && <><div><p className={s.asked}>{row?.prompt ?? question?.prompt ?? idea.title}</p>{said && row?.outcome !== 'right' && <p className={s.asked}>You said {`“${said.replace(/[.\s]+$/, '')}”`}</p>}<h2 className={s.answer}>{question?.answer ?? idea.claim}</h2></div><Grains of={idea} ink={idea.topicRef.ink} size={92} /></>}
      </header>
      <Conversation thread={thread} />
      {idea && !thread.list.length && <div className={s.first}>{openers({ question, kind: idea.kind, said, outcome: row?.outcome, like: idea.near.find((n) => n.how === 'like')?.idea.title }).map((say) => <button key={say} type="button" onClick={() => (say === LOST ? lost() : thread.ask({ say, about: on }))}>{say}</button>)}</div>}
    </div>
    <div ref={foot} className={s.foot}><Box thread={thread} about={on} placeholder="Ask about this" focus={touch ? 0 : 1 + thread.list.length} onAdded={({ topic, did, say }) => thread.add({ message: { say }, bits: [{ did }, { show: { kind: 'topic', id: topic } }] })} /></div>
  </div>;
}
