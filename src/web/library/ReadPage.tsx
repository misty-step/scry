import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { Link } from 'wouter';
import type { IdeaCard, Ink, Lesson as LessonData, Source } from '../../shared/types';
import { setOf } from '../grains/Picture';
import { Lesson, LessonStill } from '../lesson/Lesson';
import type { Out } from '../lib/api';
import { client } from '../lib/data';
import { useMode } from '../lib/look';
import { isStill } from '../study/keys';
import { Button, IconButton } from '../ui/Button';
import { Byline } from '../ui/Byline';
import { Icon } from '../ui/Icon';
import { Menu } from '../ui/Menu';
import { Engraving } from './Engraving';
import { Frame, Gone } from './Frame';
import { pick_up } from './grow';
import { lessonOf, useKept } from './kept';
import { isDrawn, Whole } from './Lessons';
import { useListening, type Heard } from './listen';
import { Living } from './Living';
import { useGrowing } from './places';
import { isList, isShort, passagesOf, spotsOf, stopAt, stoppedAt, type Note, type Passage } from './reading';
import { sideOf } from './script';
import { Tile } from './Tile';
import { Main, whose } from './TopicPage';
import f from './frame.module.css';
import s from './read.module.css';

type Press = Promise<unknown>[] | null;
/** The side of a picture in a list of short things. */
const SMALL = 96;

/** A topic as one continuous page to read, with its pictures and sources. */
export function ReadPage({ id }: { id: string }) {
  const { data, error, offline } = useKept('topic', { id }, { every: (d) => (d?.making ? 1500 : false) });
  if (!data) return error || offline ? <Gone what="topic" error={error} /> : <Frame home={`/topic/${id}`} wide ready={false} />;
  return <Reading t={data} />;
}

function Reading({ t }: { t: Out<'topic'> }) {
  const passages = useMemo(() => passagesOf(t), [t]), { spots, first } = useMemo(() => spotsOf(t, passages), [t, passages]), page = useRef<HTMLElement>(null), head = useRef<HTMLDivElement>(null);
  const { at, begin, stop, next, back } = useListening(spots), [press, setPress] = useState<Press>(null), verse = t.kind === 'text', list = !verse && isList(passages), opens = !verse && !list && passages[0]?.i.picture ? passages[0].i : null;
  const heardIn = at ? first.findLastIndex((n) => n <= at.spot) : -1, [left, setLeft] = useState(() => { const was = stoppedAt(t.id); return was ? passages.findIndex((p) => p.i.id === was) : -1; }), [reached, reach] = useState(0), [many, end] = useGrowing(`/read/${t.id}`, passages.length, 40, press ? passages.length : Math.max(heardIn, reached) + 6), shown = passages.slice(0, many), dock = useDock(head, at !== null);
  useFollowing(page, at); usePrinting(setPress); useRest(passages);
  // From where they are: the first words that are properly on the screen.
  const here = () => { const all = [...page.current!.querySelectorAll<HTMLElement>('[data-spot]')], low = innerHeight * 0.22; return Number((all.find((el) => el.getBoundingClientRect().bottom > low) ?? all[0])?.dataset.spot ?? 0); };
  useStopping(t.id, page, () => passages[first.findLastIndex((n) => n <= here())]?.i.id, passages[1]?.i.id);
  const goOn = () => { const spot = first[left]!; flushSync(() => { reach(left); setLeft(-1); }); const el = page.current!.querySelector(`[data-spot="${spot}"]`); if (el) scrollTo({ top: scrollY + el.getBoundingClientRect().top - 84 }); };
  const listen = (from: number) => (at ? stop() : begin(from)), said = (n: number) => (at?.spot === n ? at : null);
  return <Frame home={`/topic/${t.id}`} ink={t.ink} wide keys={at ? { ArrowRight: next, ArrowLeft: back } : {}} end={<Menu items={[{ label: 'Print', icon: 'download', run: () => void print(setPress) }]}><IconButton icon="more" label="More" /></Menu>}>
    <article ref={page} className={s.read} data-listening={at ? '' : undefined} data-verse={verse || undefined} data-list={list || undefined} onClick={(e) => { const spot = (e.target as Element).closest<HTMLElement>('[data-spot]'); if (at && spot && !(e.target as Element).closest('a,button') && getSelection()?.isCollapsed !== false) begin(Number(spot.dataset.spot)); }}>
      <header className={s.open} data-bare={!opens || undefined}>
        {opens && <Opening i={opens} ink={t.ink} press={press} />}
        <div style={sideOf(t.about || t.title)}>
          <h1 className={`${f.title} ${s.title}`} data-spot={0}><Said words={t.title} at={said(0)} /></h1>
          {t.about && !verse && <p className={s.about} data-spot={1}><Said words={t.about} at={said(1)} /></p>}
          <div ref={head} className={s.listen}>{passages.length > 0 && <Button size="small" onClick={() => listen(0)}><Icon name={at ? 'stop' : 'sound'} />{at ? 'Stop' : 'Listen'}</Button>}{left > 1 && !at && <Button size="small" look="bare" onClick={goOn}>Go on reading</Button>}</div>
        </div>
      </header>
      {shown.map((p, k) => (verse ? <Line key={p.i.id} p={p} spot={first[k]!} at={k === heardIn ? at : null} /> : <Piece key={p.i.id} p={p} spot={first[k]!} at={k === heardIn ? at : null} ink={t.ink} bare={p.i === opens} small={list && isShort(p)} press={press} />))}
      {end && <div ref={end} />}
      {!passages.length && <p className={s.none}>{t.making?.doing ?? 'There is nothing to read in this yet.'}</p>}
      {!end && <footer className={s.end}>
        {t.sources.length > 0 && <Sources sources={t.sources} passages={passages} />}
        {passages.length > 0 && <div className={s.on}><Main t={t} any /></div>}
        <Byline by={t.madeBy} at={t.createdAt} id={t.id} />
      </footer>}
    </article>
    {passages.length > 0 && <div className={s.dock} data-shown={dock || undefined}><Button size="small" className={s.pill} tabIndex={dock ? 0 : -1} onClick={() => listen(here())}><Icon name={at ? 'stop' : 'sound'} />{at ? 'Stop' : 'Listen'}</Button></div>}
  </Frame>;
}

/** Words being read aloud: the sentence that is heard stays, and the rest steps back. */
function Said({ words, at }: { words: string; at: Heard | null }) {
  const from = at?.now ? words.indexOf(at.now) : -1; if (!at || from < 0) return at ? <mark>{words}</mark> : <>{words}</>;
  return <>{words.slice(0, from)}<mark>{at.now}</mark>{words.slice(from + at.now!.length)}</>;
}

/** The picture a page opens with. The small one that was tapped grows into it. */
function Opening({ i, ink, press }: { i: IdeaCard; ink: Ink; press: Press }) {
  const [came] = useState(() => pick_up(i.id)); return press ? <Engraving i={i} ink={ink} press={press} /> : <Living i={i} ink={ink} came={came} whole />;
}

/** One idea among the others: its name, its picture, its words, and whatever was drawn to explain it. */
const Piece = memo(function Piece({ p, spot, at, ink, bare, small, press }: { p: Passage; spot: number; at: Heard | null; ink: Ink; bare: boolean; small: boolean; press: Press }) {
  const { i } = p, title = spot + (p.part ? 1 : 0), text = title + (p.name ? 1 : 0), said = (n: number) => (at?.spot === n ? at : null);
  const [open, setOpen] = useState<number | null>(null);
  return <>{p.part && <h2 className={s.part} data-spot={spot}><Said words={p.part} at={said(spot)} /></h2>}<section className={s.piece} data-small={small || undefined}>
    <div className={s.words}>
      {small ? <Tile of={i} ink={ink} side={SMALL} /> : !bare && (i.picture || i.kind === 'symbol' || i.kind === 'place') && <Engraving i={i} ink={ink} press={press} />}
      <div>{p.name && <h3 style={small ? undefined : sideOf(p.words[0]!)} data-spot={title}><Link href={`/idea/${i.id}`}><Said words={p.name} at={said(title)} /></Link></h3>}
        {p.words.map((w, n) => <p key={n} data-spot={text + n}><Said words={w} at={said(text + n)} />{n === p.words.length - 1 && p.notes.map((x) => <Mark key={x.n} n={x.n} open={open} onOpen={setOpen} />)}</p>)}</div>
    </div>
    {p.notes.length > 0 && <div className={s.notes}>{p.notes.map((x) => <Written key={x.n} note={x} open={open === x.n} />)}</div>}
    {p.lessons.map((l) => <Drawn key={l.id} id={l.id} kind={l.kind} i={i} ink={ink} text={p.words.join('\n\n')} press={press} />)}
  </section></>;
});
/** One line of a text to know by heart. */
const Line = memo(function Line({ p, spot, at }: { p: Passage; spot: number; at: Heard | null }) {
  const [open, setOpen] = useState<number | null>(null);
  return <div className={s.line} dir="auto" data-begins={p.part ? '' : undefined}><p data-spot={spot}><Said words={p.words[0]!} at={at} />{p.notes.map((x) => <Mark key={x.n} n={x.n} open={open} onOpen={setOpen} />)}</p>{p.notes.map((x) => <Written key={x.n} note={x} open={open === x.n} />)}</div>;
});

/** The number of a note. On a wide page the note stands beside the words already; otherwise it opens under them. */
const Mark = ({ n, open, onOpen }: { n: number; open: number | null; onOpen(n: number | null): void }) => <button type="button" className={s.mark} aria-expanded={open === n} aria-controls={`note-${n}`} aria-label={`Note ${n}`} onClick={() => onOpen(open === n ? null : n)}>{n}</button>;
const Written = ({ note: { n, says, where, source }, open }: { note: Note; open: boolean }) => <aside id={`note-${n}`} className={s.note} data-open={open || undefined}><i aria-hidden>{n}</i>{says && (source ? <q>{says}</q> : says)}{source && <From source={source} where={where} />}</aside>;
const From = ({ source, where }: { source: Source; where: string }) => <span className={s.from}>{source.url ? <a href={source.url} target="_blank" rel="noreferrer">{source.title || source.url}</a> : source.title}{[whose(source), where].filter(Boolean).map((x) => `, ${x}`).join('')}</span>;

function Sources({ sources, passages }: { sources: Source[]; passages: Passage[] }) {
  const quoted = useMemo(() => Map.groupBy(passages.flatMap((p) => p.notes).filter((n) => n.source), (n) => n.source!.id), [passages]);
  return <section className={s.sources}><h2>Sources</h2><ul>{sources.map((x) => <li key={x.id}>{x.url ? <a href={x.url} target="_blank" rel="noreferrer">{x.title || x.url}</a> : <span>{x.title}</span>}{whose(x) && <small>{whose(x)}</small>}
    {quoted.get(x.id)?.map((q) => <p key={q.n} className={s.quoted}><sup>{q.n}</sup> {q.says && `“${q.says}”`}{q.where && ` ${q.where}`}</p>)}</li>)}</ul></section>;
}

/** What was drawn to explain it, as its last drawing. Tapped, the lesson plays. */
function Drawn({ id, kind, i, ink, text, press }: { id: string; kind: string; i: IdeaCard; ink: Ink; text: string; press: Press }) {
  const [it, set] = useState<LessonData | null>(() => client.getQueryData(['lesson', { id }]) ?? null), [playing, play] = useState(false), room = useRef<HTMLElement>(null);
  useEffect(() => {
    if (it) return; let live = true; const get = () => lessonOf(id).then((l) => { if (live) set(l); }, () => {}); if (press) { press.push(get()); return () => { live = false; }; }
    const w = new IntersectionObserver(([e]) => { if (e!.isIntersecting) { w.disconnect(); void get(); } }, { rootMargin: '1600px' }); w.observe(room.current!); return () => { live = false; w.disconnect(); };
  }, [id, it, press]);
  const drawing = it && isDrawn(it) && it.body.kind === 'steps' ? it.body.steps.findLast((x) => x.svg || x.scene) : null;
  return <figure ref={room} className={s.drawn} data-still={kind === 'steps' || undefined} data-none={(it && kind === 'steps' && !drawing) || undefined}>
    {kind === 'steps' ? <><div className={s.still}>{drawing && <LessonStill lesson={it!} ink={ink} />}</div>{drawing && <figcaption>{drawing.say}<button type="button" onClick={() => play(true)}><Icon name="play" size={18} />Play the lesson</button></figcaption>}</> : it && <Button size="small" onClick={() => play(true)}>{kind === 'play' ? 'Try it yourself' : 'Watch it explained'}</Button>}
    {it && <Whole open={playing} onClose={() => play(false)} title={i.title}>{playing && <Lesson lesson={it} idea={i} ink={ink} text={text} onDone={() => play(false)} done="Done" />}</Whole>}
  </figure>;
}

/** The button that listens is at hand again whenever someone goes back a little, and for as long as the voice speaks. */
function useDock(head: RefObject<HTMLElement | null>, listening: boolean) {
  const [away, setAway] = useState(false), [up, setUp] = useState(false);
  useEffect(() => { const w = new IntersectionObserver(([e]) => setAway(!e!.isIntersecting && e!.boundingClientRect.top < 0)); w.observe(head.current!); return () => w.disconnect(); }, [head]);
  useEffect(() => { let turned = scrollY, last = scrollY, was = false; const on = () => { const y = scrollY, now = y < last; if (now !== was) { turned = last; was = now; } last = y; if (Math.abs(y - turned) > 24) setUp(now); }; addEventListener('scroll', on, { passive: true }); return () => removeEventListener('scroll', on); }, []);
  return away && (listening || up);
}

/** The page goes along with the voice, until someone scrolls elsewhere to read for themselves. */
function useFollowing(page: RefObject<HTMLElement | null>, at: Heard | null) {
  const own = useRef(false);
  useEffect(() => { const mine = () => { own.current = true; }; addEventListener('wheel', mine, { passive: true }); addEventListener('touchmove', mine, { passive: true }); return () => { removeEventListener('wheel', mine); removeEventListener('touchmove', mine); }; }, []);
  useEffect(() => { own.current = false; }, [!at]);
  useEffect(() => {
    const el = at && page.current!.querySelector('mark'); if (!el) return; const r = el.getBoundingClientRect(), seen = r.top > 60 && r.bottom < innerHeight * 0.78;
    if (seen) own.current = false; else if (!own.current) scrollTo({ top: scrollY + r.top - innerHeight * 0.3, behavior: isStill() ? 'auto' : 'smooth' });
  }, [at, page]);
}

/** Remember how far someone read, once they are past the beginning. At the end there is nothing left to go on with. */
function useStopping(topic: string, page: RefObject<HTMLElement | null>, reading: () => string | undefined, second: string | undefined) {
  const now = useRef(reading); now.current = reading;
  useEffect(() => {
    let pause = 0; const look = () => { const it = now.current(), over = page.current!.getBoundingClientRect().bottom < innerHeight + 40; if (over) stopAt(topic, null); else if (it && scrollY > innerHeight && it !== second) stopAt(topic, it); }, on = () => { clearTimeout(pause); pause = window.setTimeout(look, 250); };
    addEventListener('scroll', on, { passive: true }); return () => { clearTimeout(pause); removeEventListener('scroll', on); };
  }, [topic, second]);
}

/** What is further down comes while nothing else is going on, so that the page can be read to its end without a connection. */
function useRest(passages: Passage[]) {
  const mode = useMode();
  useEffect(() => {
    if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return; let live = true;
    const start = setTimeout(async () => { for (let n = 0; live && n < Math.min(passages.length, 90); n += 6) { const some = passages.slice(n, n + 6); await Promise.allSettled([...some.map((p) => setOf(p.i, mode, 11_000)), ...some.flatMap((p) => p.lessons.map((l) => lessonOf(l.id)))]); await new Promise((r) => setTimeout(r, 300)); } }, 2500);
    return () => { live = false; clearTimeout(start); };
  }, [passages, mode]);
}

// ── On paper ─────────────────────────────────────────────────────────────────

/** Everything is fetched and drawn first, in black on white, also from a dark screen. */
async function print(setPress: (p: Press) => void) {
  const wait: Promise<unknown>[] = [], root = document.documentElement, dark = !root.classList.contains('light'); if (dark) root.classList.add('light');
  flushSync(() => setPress(wait));
  for (let n = 0; n < wait.length; n++) await wait[n];
  // An iPhone goes on at once while it is still drawing the pages, so the screen is given back a little later.
  const over = new Promise<void>((r) => { addEventListener('afterprint', () => setTimeout(r, 1000), { once: true }); addEventListener('pointerdown', () => r(), { once: true }); });
  window.print(); await over; if (dark) root.classList.remove('light'); setPress(null);
}
/** The browser's own way to print would not wait for the pictures. */
function usePrinting(setPress: (p: Press) => void) {
  useEffect(() => { const key = (e: KeyboardEvent) => { if (e.key === 'p' && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey) { e.preventDefault(); void print(setPress); } }; addEventListener('keydown', key); return () => removeEventListener('keydown', key); }, [setPress]);
}
