import { useMemo, useRef, useState, useSyncExternalStore, type MouseEvent, type RefObject } from 'react';
import { Link, useLocation } from 'wouter';
import type { IdeaCard, Ink, Source, TopicCard } from '../../shared/types';
import { preload } from '../grains/Picture';
import { Problem, type Out } from '../lib/api';
import { client, tellProblem, useDo } from '../lib/data';
import { useMode } from '../lib/look';
import { Composer } from '../talk/Composer';
import { Button, IconButton } from '../ui/Button';
import { Byline } from '../ui/Byline';
import { Menu } from '../ui/Menu';
import { toast } from '../ui/Toast';
import { Frame, Gone } from './Frame';
import { let_go, turn } from './grow';
import { HowWell } from './HowWell';
import { ALL, forget, library, useKept } from './kept';
import { useGrowing, useTall } from './places';
import { isMade } from './row';
import { sideOf } from './script';
import { Tile, useFading } from './Tile';
import { Verse } from './Verse';
import { SaveOrNot, useDraft, Words } from './Words';
import f from './frame.module.css';
import s from './topic.module.css';

/** What the library showed a moment ago, so that a topic opens with its pictures there. */
const inLibrary = (id: string): TopicCard | undefined => client.getQueryData<Out<'library'>>(['library', ALL])?.topics.find((t) => t.id === id);

/** One topic: what it is, the one button that studies it, and its ideas in order. */
export function TopicPage({ id }: { id: string }) {
  const { data, error, offline } = useKept('topic', { id }, { every: (d) => (d && isMade(d) ? 900 : false) }), gone = error instanceof Problem && error.status === 404, t = data ?? (gone ? undefined : inLibrary(id));
  if (!t) return error || offline ? <Gone what="topic" error={error} /> : <Frame home="/library" ready={false} />;
  return <Topic t={t} full={data} />;
}

function Topic({ t, full }: { t: TopicCard; full?: Out<'topic'> }) {
  const [, go] = useLocation(), title = useRef<HTMLHeadingElement>(null), set = useDo('set_topic'), read = !!full?.text.some((x) => x.text && !t.ideas.find((i) => i.id === x.idea)?.archived);
  const ideas = useMemo(() => t.ideas.filter((i) => !i.archived), [t.ideas]), away = useMemo(() => t.ideas.filter((i) => i.archived), [t.ideas]), busy = isMade(t), watched = useRef(busy); watched.current ||= busy && (t.kind !== 'text' || t.state === 'making');
  const words = useDraft({ title: t.title, about: t.about }, (changed, done) => set.mutate({ id: t.id, ...changed }, { onSuccess: done }));
  const more = useMore(t);
  return <Frame home="/library" ink={t.ink} end={<Menu items={[{ label: 'Rename', icon: 'edit', run: words.begin }, ...more]}><IconButton icon="more" label="More" /></Menu>} box={words.on ? <SaveOrNot busy={set.isPending} any={words.any} onSave={words.done} onStop={words.stop} /> : <Composer about={{ topic: t.id }} placeholder="Ask about this, or add to it" />}>
    <header className={s.words} style={sideOf(t.about || t.title)} data-made={watched.current || undefined} onKeyDown={words.keys}>
      <Words as="h1" words={title} className={f.title} label="Title" {...words.of('title')} first one />
      {!words.on && <Fading title={title} ideas={ideas} />}
      <Words className={s.about} label="What it is about" {...words.of('about')} one />
      {watched.current && !t.about && !words.on && <p className={s.about} aria-hidden />}
    </header>
    <div className={s.does}><Main t={t} any={ideas.length > 0} />{(read || busy) && <Button disabled={!read} onClick={() => { const [first] = ideas, tile = first && document.querySelector(`main a[href$="/idea/${first.id}"] canvas`); if (tile) let_go(first.id, tile); turn(() => go(`/read/${t.id}`)); }}>Read</Button>}</div>
    {t.state !== 'failed' && (busy || ideas.length > 0) && <HowWell t={t} />}
    {t.kind === 'text' ? <Verse t={t} ideas={ideas} /> : <Ideas t={t} ideas={ideas} forms={watched.current} />}
    {busy && <Making t={t} />}
    {!busy && full && t.state !== 'failed' && <Deeper t={t} any={ideas.length > 0} />}
    {away.length > 0 && <Away ideas={away} ink={t.ink} />}
    {!!full?.sources.length && <Sources sources={full.sources} />}
    <div className={s.by}><Byline by={t.madeBy} at={t.createdAt} id={t.id} /></div>
  </Frame>;
}

/** The title breaks up as its ideas are forgotten, but never while someone is writing it. Comes after the title, which has to be there first. */
function Fading({ title, ideas }: { title: RefObject<HTMLElement | null>; ideas: IdeaCard[] }) { useFading(title, ideas); return null; }

/** The one thing to do with this topic now. */
export function Main({ t, any }: { t: TopicCard; any: boolean }) {
  const [, go] = useLocation(), begin = () => go(`/study/${t.id}`), start = useDo('set_topic', { done: begin }), again = useDo('retry', { quiet: true });
  if (t.state === 'failed') return <div className={s.failed}><p>{t.note || 'It stopped before it was finished.'}</p><Button look="main" busy={again.isPending} onClick={() => again.mutate({ topic: t.id })}>Try again</Button></div>;
  if (!any && t.state !== 'making') return null;
  const waits = t.state === 'queued' || t.state === 'paused';
  return <Button look="main" className={s.main} disabled={t.state === 'making'} busy={start.isPending} onClick={() => (waits ? start.mutate({ id: t.id, state: 'learning' }) : begin())}>{t.state === 'queued' ? 'Start now' : waits ? 'Go on' : 'Study'}</Button>;
}

/** What else can be done with a topic. Each of these can be undone. */
function useMore(t: TopicCard) {
  const [, go] = useLocation(), set = useDo('set_topic'), gone = { done: () => { forget('topic', t.id); go('/library'); } }, archive = useDo('archive', gone), remove = useDo('remove', gone), cut = useDo('recut', { done: (r) => { if (!r.did) toast({ say: 'The lines are fine as they are' }); } });
  const move = (end: boolean) => void library().then(({ topics }) => { const at = topics.map((o) => o.position); set.mutate({ id: t.id, position: end ? Math.max(...at) + 1 : Math.min(...at) - 1 }); }, tellProblem);
  return [
    t.state === 'learning' && { label: 'Pause', icon: 'pause' as const, run: () => set.mutate({ id: t.id, state: 'paused' }) }, t.state === 'learning' && { label: 'Learn it later', icon: 'later' as const, run: () => set.mutate({ id: t.id, state: 'queued' }) },
    { label: 'Move to the top', icon: 'top' as const, run: () => move(false) }, { label: 'Move to the end', icon: 'end' as const, run: () => move(true) },
    t.kind === 'text' && t.ideas.length > 0 && !isMade(t) && { label: 'Cut into lines again', icon: 'lines' as const, run: () => { if (!cut.isPending) { toast({ say: 'Cutting it into lines' }); cut.mutate({ topic: t.id }); } } },
    { label: 'Put away', icon: 'archive' as const, run: () => archive.mutate({ ids: [t.id] }), apart: true }, { label: 'Delete', icon: 'bin' as const, run: () => remove.mutate({ ids: [t.id] }) },
  ];
}

const bySection = (ideas: IdeaCard[]) => { const out: { name: string; ideas: IdeaCard[] }[] = []; for (const i of ideas) { if (!out.length || out.at(-1)!.name !== i.section) out.push({ name: i.section, ideas: [] }); out.at(-1)!.ideas.push(i); } return out; };

/** The side of a picture in a list of ideas. */
const useSide = () => useSyncExternalStore((f) => { addEventListener('resize', f); return () => removeEventListener('resize', f); }, () => (innerWidth < 900 ? 76 : 96));
function Ideas({ t, ideas, forms }: { t: TopicCard; ideas: IdeaCard[]; forms: boolean }) {
  const page = `/topic/${t.id}`, [many, end] = useGrowing(page, ideas.length, 60), parts = useMemo(() => bySection(ideas.slice(0, many)), [ideas, many]);
  return <>{parts.map((p, n) => <section key={n + p.name} className={s.part}>{p.name && <h2>{p.name}</h2>}<ol>{p.ideas.map((i) => <Listed key={i.id} page={page} i={i} ink={t.ink} forms={forms} />)}</ol></section>)}{end && <div ref={end} />}</>;
}
function Listed({ page, ...idea }: { page: string; i: IdeaCard; ink: Ink; forms: boolean }) { const el = useRef<HTMLLIElement>(null), tall = useTall(el, page, idea.i.id); return <li ref={el} style={tall}><Idea {...idea} /></li>; }
/** Its picture as strong as it is now, its name and the one thing worth knowing. */
export function Idea({ i, ink, forms = false }: { i: IdeaCard; ink: Ink; forms?: boolean }) {
  const [, go] = useLocation(), mode = useMode(), side = useSide(), href = `/idea/${i.id}`;
  const open = (e: MouseEvent) => { e.preventDefault(); let_go(i.id, e.currentTarget.querySelector('canvas') ?? e.currentTarget); turn(() => go(href)); };
  return <Link href={href} className={s.idea} onPointerDown={() => preload([i], mode)} onClick={open}><Tile of={i} memory={i.memory} ink={ink} side={side} pale={!i.memory && !forms} forms={forms} /><span>{i.title === i.glyph && !i.picture && i.claim ? <b>{i.claim}</b> : <><b>{i.title}</b>{i.claim && <span className={s.claim}>{i.claim}</span>}</>}</span></Link>;
}

function Making({ t }: { t: TopicCard }) { return <p className={s.making} role="status"><Tile of={null} ink={t.ink} side={useSide()} /><span>{t.making?.doing}</span></p>; }

function Deeper({ t, any }: { t: TopicCard; any: boolean }) {
  const add = useDo('add'), text = t.kind === 'text';
  if (text && any) return null;
  return <div className={s.deeper}>{!any && <p>There is nothing in this yet.</p>}<Button size="small" busy={add.isPending} onClick={() => add.mutate({ topic: t.id })}>{any ? 'Go deeper' : 'Write it'}</Button></div>;
}

/** Ideas that were put away, as one line that opens. */
function Away({ ideas, ink }: { ideas: IdeaCard[]; ink: Ink }) {
  const [open, setOpen] = useState(false), back = useDo('restore');
  return <section className={s.away}><button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>{ideas.length} put away</button>
    {open && <ul>{ideas.map((i) => <li key={i.id}><Idea i={i} ink={ink} /><Button size="small" busy={back.isPending && back.variables.ids[0] === i.id} onClick={() => back.mutate({ ids: [i.id] })}>Bring back</Button></li>)}</ul>}</section>;
}

const site = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };
/** Who wrote it, and where it is. */
export const whose = (x: Source) => [x.author, x.url && site(x.url)].filter(Boolean).join(', ');
function Sources({ sources }: { sources: Source[] }) {
  return <section className={s.sources}><h2>Sources</h2><ul>{sources.map((x) => <li key={x.id}>{x.url ? <a href={x.url} target="_blank" rel="noreferrer">{x.title || site(x.url)}</a> : <span>{x.title}</span>}{whose(x) && <small>{whose(x)}</small>}</li>)}</ul></section>;
}
