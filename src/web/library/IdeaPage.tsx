import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { Link, useLocation } from 'wouter';
import { standing } from '../../shared/memory';
import type { Cite, IdeaCard, IdeaFull, Ink, TopicCard } from '../../shared/types';
import { preload } from '../grains/Picture';
import { now, Problem, type Out } from '../lib/api';
import { client, useDo, useGet } from '../lib/data';
import { fade, useMode } from '../lib/look';
import { Composer } from '../talk/Composer';
import { Button, IconButton } from '../ui/Button';
import { Byline } from '../ui/Byline';
import { Input } from '../ui/Field';
import { Menu } from '../ui/Menu';
import { Sheet } from '../ui/Sheet';
import { Frame, Gone } from './Frame';
import { goBack, let_go, pick_up, turn } from './grow';
import { ALL, forget, useKept } from './kept';
import { LearnIt, Lessons } from './Lessons';
import { Living } from './Living';
import { MemoryLine } from './Memory';
import { Questions } from './Questions';
import { sideOf } from './script';
import { Tile } from './Tile';
import { whose } from './TopicPage';
import { SaveOrNot, useDraft, Words } from './Words';
import f from './frame.module.css';
import s from './idea.module.css';

/** What the page before knew of it, so that it opens with its picture and its words there. */
function seen(id: string): { card: IdeaCard; ink: Ink; text?: string } | null {
  for (const [, t] of client.getQueriesData<Out<'topic'>>({ queryKey: ['topic'] })) { const card = t?.ideas.find((i) => i.id === id); if (card) return { card, ink: t!.ink, text: t!.text.find((x) => x.idea === id)?.text }; }
  for (const [, i] of client.getQueriesData<IdeaFull>({ queryKey: ['idea'] })) { const card = i?.near.find((n) => n.idea.id === id)?.idea; if (card) return { card, ink: i!.topicRef.ink }; }
  for (const [, l] of client.getQueriesData<Out<'library'>>({ queryKey: ['library'] })) for (const t of l?.topics ?? []) { const card = t.ideas.find((i) => i.id === id); if (card) return { card, ink: t.ink }; }
  return null;
}

/** One idea in full: its living picture, its lesson, how well it is known, where it comes from, and how it is asked. */
export function IdeaPage({ id }: { id: string }) {
  // Something is being made: a picture, or a question put right. It is watched for until it comes.
  const [until, setUntil] = useState(0), { data, error, offline } = useKept('idea', { id }, { every: () => (now() < until ? 1500 : false) }), [before] = useState(() => seen(id)), i = data ?? (error instanceof Problem && error.status === 404 ? undefined : before?.card);
  if (!i) return error || offline ? <Gone what="idea" error={error} /> : <Frame home="/library" beside ready={false} />;
  return <Idea i={i} ink={data?.topicRef.ink ?? before!.ink} text={data?.text ?? before?.text ?? ''} full={data} offline={offline} watch={() => setUntil(now() + 120_000)} waiting={until} />;
}

function Idea({ i, ink, text, full, offline, watch, waiting }: { i: IdeaCard; ink: Ink; text: string; full?: IdeaFull; offline: boolean; watch(): void; waiting: number }) {
  const [came] = useState(() => pick_up(i.id)), edit = useDo('edit'), [picking, pick] = useState<'move' | 'draw' | null>(null), [asked, setAsked] = useState<{ was: string | null; gone: boolean } | null>(null), line = i.kind === 'line';
  const words = useDraft({ title: i.title, claim: i.claim, text, why: full?.why ?? '' }, (changed, done) => edit.mutate({ id: i.id, ...changed }, { onSuccess: done })), more = useMore(i, pick, full ? words.begin : undefined);
  // The old picture stays until the server has let go of it. Whichever comes after that is the new one.
  useEffect(() => { if (!asked) return; if (i.picture && (asked.gone || i.picture !== asked.was)) { setAsked(null); return; } if (!i.picture) asked.gone = true; const late = setTimeout(() => setAsked(null), Math.max(0, waiting - now())); return () => clearTimeout(late); }, [i.picture, asked, waiting]);
  // A line of a text says itself first. What follows it, if anything, is a note.
  const lesson = line && text.startsWith(i.claim) ? text.slice(i.claim.length).trim() : text;
  return <Frame home={`/topic/${i.topic}`} ink={ink} beside end={<Menu items={more}><IconButton icon="more" label="More" /></Menu>} box={words.on ? <SaveOrNot busy={edit.isPending} any={words.any} onSave={words.done} onStop={words.stop} /> : <Composer about={{ idea: i.id, topic: i.topic }} placeholder="Ask about this" />}>
    <article className={s.idea} data-came={!!came || undefined}>
      <Living i={asked ? { ...i, picture: asked.was } : i} ink={ink} came={came} drawing={!!asked} />
      <div className={s.words}>
        <header onKeyDown={words.keys} className={s.head} style={sideOf(i.claim || text || i.title)}>
          {words.on ? <><Words as="h1" className={f.title} label="Title" {...words.of('title')} first one /><Words className={s.claim} label="The one thing worth knowing" {...words.of('claim')} /></>
            : <><h1 className={f.title} style={{ fontFamily: i.memory ? fade(standing(i.memory, now())) : undefined }}>{line ? i.claim : i.title}</h1>{!line && i.claim && <p className={s.claim}>{i.claim}</p>}</>}
        </header>
        {i.archived && <Back id={i.id} />}
        {full && !full.taught && !full.memory && !i.archived && !words.on && <div className={s.learn}><LearnIt i={full} /></div>}
        <div className={s.lesson} onKeyDown={words.keys}>
          {words.on ? <><Words className={s.text} label="The lesson" {...words.of('text')} /><Words className={s.why} label="Why it is worth knowing" {...words.of('why')} /></>
            : <>{lesson && lesson !== i.claim && <div className={s.text}>{lesson.split(/\n\s*\n/).map((p, n) => <p key={n}>{p}</p>)}</div>}{full?.why && <p className={s.why}>{full.why}</p>}</>}
        </div>
        {offline && <p className={s.why}>You are offline. The rest opens when you are back.</p>}
        {full && !words.on && <>
          <Lessons i={full} />
          <MemoryLine i={full} />
          <Cites cites={full.cites} />
          <Near i={full} />
          <Questions i={full} onAside={watch} />
          <footer className={s.foot}><Link href={`/topic/${i.topic}`} className={s.topic}>{full.topicRef.title}</Link><Byline by={full.madeBy} at={full.createdAt} id={i.id} /></footer>
        </>}
      </div>
    </article>
    <Move i={i} open={picking === 'move'} onClose={() => pick(null)} />
    <Draw i={i} open={picking === 'draw'} onClose={() => pick(null)} onDraw={() => { setAsked({ was: i.picture, gone: false }); watch(); scrollTo({ top: 0, behavior: 'smooth' }); }} />
  </Frame>;
}

/** What else can be done with an idea. Each of these can be undone. */
function useMore(i: IdeaCard, pick: (p: 'move' | 'draw') => void, begin?: () => void) {
  const [, go] = useLocation(), gone = { done: () => { forget('idea', i.id); goBack(`/topic/${i.topic}`, go); } }, archive = useDo('archive', gone), remove = useDo('remove', gone);
  return [
    begin && { label: 'Edit', icon: 'edit' as const, run: begin }, { label: 'New picture', icon: 'picture' as const, run: () => pick('draw') }, { label: 'Move to another topic', icon: 'move' as const, run: () => pick('move') },
    !i.archived && { label: 'Put away', icon: 'archive' as const, run: () => archive.mutate({ ids: [i.id] }), apart: true }, { label: 'Delete', icon: 'bin' as const, run: () => remove.mutate({ ids: [i.id] }), apart: i.archived },
  ];
}
function Back({ id }: { id: string }) { const restore = useDo('restore'); return <div className={s.away}><p>This is put away, so it is not asked.</p><Button size="small" busy={restore.isPending} onClick={() => restore.mutate({ ids: [id] })}>Bring back</Button></div>; }

/** Where it comes from, in the words of whoever said it. */
function Cites({ cites }: { cites: Cite[] }) {
  if (!cites.length) return null;
  const by = [...Map.groupBy(cites, (c) => c.source.id).values()];
  return <section className={s.part}><h2>Where it comes from</h2>{by.map((all) => { const { source } = all[0]!, from = [whose(source), all.map((c) => c.where).filter(Boolean).join(', ')].filter(Boolean).join(', '); return <figure key={source.id} className={s.cite}>
    {all.filter((c) => c.quote).map((c) => <blockquote key={c.quote}>“{c.quote}”</blockquote>)}
    <figcaption>{source.url ? <a href={source.url} target="_blank" rel="noreferrer">{source.title || source.url}</a> : source.title}{from && <small>{from}</small>}</figcaption>
  </figure>; })}</section>;
}

const HOW = { needs: 'It builds on', needed_by: 'It leads to', like: 'Easily confused with' } as const;
/** What it rests on, what rests on it and what it is mixed up with, as small pictures. */
function Near({ i }: { i: IdeaFull }) {
  return <>{(['needs', 'needed_by', 'like'] as const).map((how) => { const all = i.near.filter((n) => n.how === how && !n.idea.archived); return all.length > 0 && <section key={how} className={s.part}><h2>{HOW[how]}</h2><ul className={s.near}>{all.map(({ idea }) => <li key={idea.id}><One i={idea} ink={i.topicRef.ink} /></li>)}</ul></section>; })}</>;
}
function One({ i, ink }: { i: IdeaCard; ink: Ink }) {
  const [, go] = useLocation(), mode = useMode(), href = `/idea/${i.id}`, open = (e: MouseEvent) => { e.preventDefault(); let_go(i.id, e.currentTarget.querySelector('canvas')!); turn(() => go(href)); };
  return <Link href={href} className={s.one} onPointerDown={() => preload([i], mode)} onClick={open}><Tile of={i} memory={i.memory} ink={ink} side={76} pale={!i.memory} /><span>{i.title}</span></Link>;
}

function Move({ i, open, onClose }: { i: IdeaCard; open: boolean; onClose(): void }) {
  const { data } = useGet('library', ALL, { enabled: open }), move = useDo('edit', { done: onClose });
  return <Sheet open={open} onClose={onClose} title="Move to another topic"><ul className={s.topics}>{data?.topics.filter((t) => t.id !== i.topic).map((t) => <li key={t.id}><button type="button" disabled={move.isPending} onClick={() => move.mutate({ id: i.id, topic: t.id })}>{t.title}</button></li>)}</ul>{data && data.topics.length < 2 && <p className={s.none}>There is no other topic yet.</p>}</Sheet>;
}

function Draw({ i, open, onClose, onDraw }: { i: IdeaCard; open: boolean; onClose(): void; onDraw(): void }) {
  const [scene, setScene] = useState(''), box = useRef<HTMLDivElement>(null), draw = useDo('redraw', { done: () => { onClose(); setScene(''); onDraw(); } }), send = () => { if (!draw.isPending) draw.mutate({ idea: i.id, scene }); };
  return <Sheet open={open} onClose={onClose} title="A new picture"><div ref={box} className={s.draw} onKeyDown={(e: KeyboardEvent) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && (e.target as Element).tagName === 'INPUT') send(); }}>
    <Input label="What should it show?" showLabel placeholder="Something else" value={scene} maxLength={400} onChange={(e) => setScene(e.target.value)} />
    <Button look="main" wide busy={draw.isPending} onClick={send}>Draw it</Button>
  </div></Sheet>;
}
