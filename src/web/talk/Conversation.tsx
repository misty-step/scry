import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { Grains } from '../grains/Picture';
import { useGet } from '../lib/data';
import { Button, IconButton } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { Another } from './Another';
import s from './conversation.module.css';
import { scrollerOf } from './hold-still';
import { hush, useSpeaker } from './speaker';
import type { Exchange, Shown, Thread } from './thread';

/** What was said and what came back. The same view above the one box and in the Ask sheet. */
export function Conversation({ thread }: { thread: Thread }) {
  const end = useRef<HTMLDivElement>(null), own = useRef(false), last = thread.list.at(-1);
  // Follow the words down, but never push the start of the reply out of sight: it is read from the top.
  useEffect(() => { own.current = false; const box = scrollerOf(end.current), left = () => { own.current = true; }; box?.addEventListener('wheel', left, { passive: true }); box?.addEventListener('touchmove', left, { passive: true }); return () => { box?.removeEventListener('wheel', left); box?.removeEventListener('touchmove', left); }; }, [last?.key]);
  const follow = () => { const box = scrollerOf(end.current), it = end.current?.lastElementChild as HTMLElement | null; if (!box || !it || own.current) return; const top = it.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - 12; box.scrollTop = Math.min(box.scrollHeight - box.clientHeight, top); };
  useLayoutEffect(follow);
  return <div ref={end} className={s.talk}>{thread.list.map((it) => <One key={it.key} it={it} thread={thread} last={it === last} follow={follow} />)}</div>;
}

function One({ it, thread, last, follow }: { it: Exchange; thread: Thread; last: boolean; follow(): void }) {
  const { now } = useSpeaker(), [, go] = useLocation(), begun = useRef(!it.over), words = it.bits.flatMap((b) => ('words' in b ? [b.words] : [])).join('\n\n'), mine = [it.message.say, it.message.names?.join(', ')].filter(Boolean).join(' · ');
  // A picture that belongs after a sentence waits until the sentence is there to read.
  const [read, setRead] = useState<readonly number[]>([]), mark = useCallback((i: number, all: boolean) => setRead((r) => (all ? [...r, i] : r.filter((x) => x !== i))), []);
  const at = begun.current ? it.bits.findIndex((b, i) => 'words' in b && !read.includes(i)) : -1, bits = at < 0 ? it.bits : it.bits.slice(0, at + 1), all = at < 0;
  return <section className={s.one}>
    <p className={s.mine}><span className="sr">You: </span>{mine}</p>
    {bits.map((b, i) => 'words' in b ? <Words key={i} i={i} text={b.words} fresh={begun.current} aloud={it.aloud} now={it.aloud ? now : null} onGrow={follow} onShown={mark} />
      : 'did' in b ? <p key={i} className={s.did} data-undone={b.undone || undefined}><Icon name={b.undone ? 'undo' : 'check'} size={18} /><span>{b.did.say}</span>{!b.undone && b.did.say !== 'Undone' && <Button look="bare" size="small" onClick={() => void thread.undo(b)}>Undo</Button>}</p>
        : 'help' in b ? <Another key={i} it={b} fail={(e) => thread.fail(it, e)} />
          : 'show' in (bits[i - 1] ?? {}) ? null : <Pictures key={i} list={run(bits, i)} />)}
    {it.doing && all && <p className={s.doing}>{it.doing}</p>}
    {it.problem && all && <p className={s.problem}>{it.problem}{last && <Button look="bare" size="small" onClick={() => (it.spent ? go('/settings/plan') : thread.again(it))}>{it.spent ? 'See your plan' : 'Try again'}</Button>}</p>}
    {it.over && all && words && !it.problem && <IconButton className={s.aloud} icon={it.aloud ? 'stop' : 'sound'} label={it.aloud ? 'Stop reading' : 'Read this aloud'} onClick={() => (it.aloud ? hush() : void thread.read(it))} />}
    <div className="sr" role="status">{it.over ? it.problem || words || it.bits.flatMap((b) => ('did' in b ? [b.did.say] : [])).join('. ') : it.doing}</div>
  </section>;
}
/** The things shown one after another from here on. */
const run = (bits: Exchange['bits'], from: number): Shown[] => { const out: Shown[] = []; for (const b of bits.slice(from)) { if (!('show' in b)) break; out.push(b.show); } return out; };

/** Scry's words. While they arrive each one fades in, evenly, however unevenly they come. While they are read aloud, the sentence being read stands out. */
function Words({ i, text, fresh, aloud, now, onGrow, onShown }: { i: number; text: string; fresh: boolean; aloud: boolean; now: string | null; onGrow(): void; /** Whether all of it is there to read. */ onShown(i: number, all: boolean): void }) {
  const [shown, setShown] = useState(fresh ? 0 : Infinity), all = text.length, done = shown >= all;
  useEffect(() => { if (done) return; const id = requestAnimationFrame(() => setShown((n) => n + Math.max(1.6, (all - n) / 14))); return () => cancelAnimationFrame(id); }, [shown, all, done]);
  useLayoutEffect(onGrow); useEffect(() => { onShown(i, done); }, [i, done, onShown]);
  const from = now ? text.indexOf(now) : -1, to = from < 0 ? -1 : from + now!.length;
  const visible = done ? all : Math.max(0, text.lastIndexOf(' ', shown)), paragraphs: { at: number; word: string }[][] = [[]];
  for (const m of text.matchAll(/\n\s*\n|\S+/g)) { if (m.index >= visible && visible < all) break; if (/^\s/.test(m[0])) paragraphs.push([]); else paragraphs.at(-1)!.push({ at: m.index, word: m[0] }); }
  return <div className={s.words} data-fresh={fresh || undefined} data-reading={(aloud && !!now) || undefined} aria-hidden={!done || undefined}>{paragraphs.map((p, i) => <p key={i}>{p.map(({ at, word }) => <span key={at} data-now={(at >= from && at < to) || undefined}>{word} </span>)}</p>)}</div>;
}

/** Ideas and topics it is talking about, as pictures that open them. */
function Pictures({ list }: { list: Shown[] }) { return <ul className={s.pictures}>{list.map((it) => <li key={it.id}><Pictured it={it} /></li>)}</ul>; }
function Pictured({ it }: { it: Shown }) {
  const { data } = useGet('library', { brief: true }), topics = data?.topics, topic = topics?.find((t) => t.id === it.id || t.ideas.some((i) => i.id === it.id)), here = topic?.ideas.find((i) => i.id === it.id);
  // Something put away is not in the library, but can still be looked at.
  const { data: away } = useGet('idea', { id: it.id, peek: true }, { enabled: !!topics && !topic && it.kind === 'idea' });
  const idea = here ?? away, ink = topic?.ink ?? away?.topicRef.ink, title = it.kind === 'topic' ? topic?.title : idea?.title;
  const of = it.kind === 'idea' ? idea : (topic?.ideas.find((i) => i.picture) ?? topic?.ideas[0] ?? (topic && { id: topic.id, picture: null, glyph: topic.title.slice(0, 1) }));
  return title ? <Link href={`/${it.kind}/${it.id}`} data-ink={ink}>{of && <Grains of={of} ink={ink} size={92} />}<span>{title}</span></Link> : <span className={s.none} />;
}
