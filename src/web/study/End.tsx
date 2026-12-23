import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Link, useLocation } from 'wouter';
import { standing, until } from '../../shared/memory';
import type { IdeaCard, Ink, TopicCard } from '../../shared/types';
import { RemindOffer } from '../account/RemindOffer';
import { glyphGrains } from '../grains/glyph';
import { setOf } from '../grains/Picture';
import { prefix, seedOf } from '../grains/set';
import { now, tz } from '../lib/api';
import { useDo, useGet, useMe } from '../lib/data';
import { inksOf, useMode } from '../lib/look';
import { useOnline, useWaiting } from '../lib/offline';
import { feel } from '../lib/sound';
import { let_go, turn } from '../library/grow';
import { Button } from '../ui/Button';
import s from './end.module.css';
import { useFit } from './fit';
import { useKeys } from './keys';
import type { Sitting, View } from './sitting';
import st from './study.module.css';
import { seats, Together, type Seat } from './together';

interface Shown { idea: IdeaCard; ink: Ink; hold: number }
/** How many of the latest ideas stand there when nothing was kept today. */
const FEW = 12;
const beingMade = (t: TopicCard) => t.state === 'making' || (t.state === 'learning' && !!t.making);

/**
 * Nothing is owed. What was kept today gathers, one sentence says so, and the button offers one more thing by name.
 * While something is being made it takes shape here, and begins by itself once there is something to learn.
 */
export function End({ it, v, topic, main }: { it: Sitting; v: View; topic?: string; main: HTMLElement }) {
  const { data: lib } = useGet('library', { brief: true }, { every: (d) => (d?.topics.some((t) => beingMade(t)) ? 2500 : false) }), online = useOnline(), waiting = useWaiting(), [, go] = useLocation(), again = useDo('retry', { quiet: true });
  const mine = useMemo(() => lib?.topics.filter((t) => !topic || t.id === topic) ?? [], [lib, topic]), making = mine.filter(beingMade), { problem, kept, today } = v, offer = online ? (today?.offer ?? null) : null;
  // Until something is kept, what is being made is all there is to see. For a topic they opened by name it always is.
  const forming = (topic || (!kept.length && !today?.answered)) && making.find((t) => t.state === 'making'), failed = !forming && !kept.length && !offer?.idea ? mine.find((t) => t.state === 'failed') : undefined;
  useReady(it, mine);
  useEffect(() => { if (online && problem?.code === 'offline') void it.load(); }, [online]);

  const shown = useMemo<Shown[]>(() => {
    if (forming) return forming.ideas.map((idea) => ({ idea, ink: forming.ink, hold: 1 }));
    const all = new Map(lib?.topics.flatMap((t) => t.ideas.map((idea) => [idea.id, { idea, ink: t.ink }] as const)));
    // Nothing kept today: what they met last stands here as well as it is remembered, rather than an empty page.
    if (!kept.length) return [...all.values()].filter((x) => x.idea.memory && !x.idea.archived).sort((a, b) => a.idea.memory!.at - b.idea.memory!.at).slice(-FEW).map((x) => ({ ...x, hold: standing(x.idea.memory, now()) }));
    // What was answered here a moment ago stands. The rest of today is as strong as it is by now.
    return kept.flatMap((id) => { const met = it.met.get(id), had = all.get(id); return met ? [{ idea: met.idea, ink: met.topic.ink, hold: 1 }] : had ? [{ ...had, hold: had.idea.memory ? standing(had.idea.memory, now()) : 1 }] : []; });
  }, [forming, lib, kept, it]);

  const heading = problem ? problem.message : forming ? forming.title : failed ? failed.title : kept.length ? `You kept ${kept.length === 1 ? 'one idea' : `${kept.length.toLocaleString()} ideas`} today.` : today?.answered ? 'That is all for today.' : 'Nothing to go over right now.';
  const note = problem ? (problem.code === 'offline' ? 'Nothing is kept on this device yet. Your questions start as soon as you are back.' : problem.fix === 'Try again.' ? '' : problem.fix) : forming ? (forming.making?.doing ?? 'Getting started') : failed ? failed.note : making[0] ? `${making[0].title} is still being made. It goes on by itself when more is ready.` : '';
  const later = waiting ? `${waiting === 1 ? 'One answer' : `${waiting} answers`} will be read when you’re back online` : today?.next && !forming ? `Next questions ${until(today.next, now(), tz)}` : '';
  const act: { says: string; run(): void } | null = problem?.code === 'plan' ? { says: 'See your plan', run: () => go('/settings/plan') } : problem?.code === 'offline' ? null : problem ? { says: 'Try again', run: () => void it.load() } : failed ? { says: 'Try again', run: () => again.mutate({ topic: failed.id }) } : forming || !offer ? null
    : offer.do === 'add' ? { says: 'Add something to learn', run: () => go('/library?add') } : { says: offer.do === 'learn' && offer.idea ? `Learn ${offer.idea.title}` : offer.do === 'start' && offer.topic ? `Start ${offer.topic.title}` : `Go over ${offer.count ?? 'a few'} more`, run: () => void it.carryOn(offer) };

  const head = useRef<HTMLHeadingElement>(null), slot = useRef<HTMLUListElement>(null), came = useRef(performance.now()); useFit(main, slot, [heading, note, act?.says, later].join('|'), false);
  useEffect(() => { head.current?.focus({ preventScroll: true }); }, []);
  // Whoever pressed Enter through a whole session should not find themselves in another one.
  useKeys({ Enter: () => { if (performance.now() - came.current > 700) act?.run(); } });
  return <>
    <Pictures list={problem ? [] : shown} label={forming ? 'Ideas so far' : kept.length ? 'Kept today' : 'Learned lately'} slot={slot} made={forming ? forming.ink : null} sound={!forming && kept.length > 0 && it.met.size > 0} />
    <section className={`${st.words} ${st.come}`}>
      <h1 ref={head} tabIndex={-1} className={st.question} data-long={heading.length > 100 || undefined}>{heading}</h1>
      {note && <p className={st.note} role={forming ? 'status' : undefined}>{note}</p>}
    </section>
    {kept.length > 0 && !forming && !problem && <div className={s.remind}><RemindOffer /></div>}
    <div className={st.main}>{act && <Button look="main" wide className={s.named} busy={again.isPending} onClick={act.run}><span>{act.says}</span></Button>}</div>
    <div className={st.rest}>{later && <span className={st.back}>{later}</span>}</div>
  </>;
}

/** Nothing at all yet: there is one thing to do first, and it is not studying. */
export function useNothing(v: View, topic?: string): boolean {
  const resting = !topic && (v.phase === 'end' || v.phase === 'opening'), { data: lib } = useGet('library', { brief: true }, { enabled: resting && v.phase === 'end' }), { data: me } = useMe();
  return resting && (lib ? !lib.topics.length : me?.counts.topics === 0);
}

/** Watches what is being made here. The moment more of it can be studied, it begins. */
function useReady(it: Sitting, topics: TopicCard[]) {
  const seen = useRef(new Map<string, { state: string; ideas: number }>());
  useEffect(() => {
    let more = false; const opened: TopicCard[] = [];
    for (const t of topics) { const was = seen.current.get(t.id), ideas = t.ideas.filter((i) => !i.memory).length; seen.current.set(t.id, { state: t.state, ideas }); if (was?.state === 'making' && t.state === 'learning') opened.push(t); else if (was && beingMade(t) && ideas > was.ideas && t.state === 'learning') more = true; }
    if (!more && !opened.length) return;
    void it.load().then(() => { const t = opened[0], idea = t?.ideas[0]; if (t && idea && it.view.phase === 'end') void it.carryOn({ do: 'learn', topic: t, idea }); });
  }, [it, topics]);
}

/** Every picture in one room, out of one dust. A touch opens the idea. */
function Pictures({ list, label, slot, made, sound }: { list: Shown[]; label: string; slot: RefObject<HTMLUListElement | null>; /** The colour of what is being made, whose dust goes on turning. */ made: Ink | null; sound: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null), all = useRef<Together>(null), mode = useMode(), [room, setRoom] = useState({ w: 0, h: 0 }), [, go] = useLocation(), heard = useRef(!sound);
  useLayoutEffect(() => { const el = slot.current!, see = () => setRoom((r) => (r.w === el.clientWidth && r.h === el.clientHeight ? r : { w: el.clientWidth, h: el.clientHeight })); see(); const watch = new ResizeObserver(see); watch.observe(el); return () => watch.disconnect(); }, [slot]);
  useEffect(() => { const t = (all.current = new Together(canvas.current!)); return () => { t.stop(); all.current = null; }; }, []);
  // Never smaller than a finger. On the fullest of days the latest are shown.
  const most = Math.max(1, Math.floor((room.w + 10) / 54) * Math.floor((room.h + 10) / 54)), few = list.slice(-most), at = useMemo(() => seats(few.length, room.w, room.h), [few.length, room]), side = at[0]?.side ?? 0;
  const what = few.map((x) => `${x.idea.id} ${x.idea.picture} ${x.hold}`).join();
  useEffect(() => {
    if (!room.w) return; let live = true; const el = slot.current!.getBoundingClientRect(), on = canvas.current!.getBoundingClientRect(), x = el.left - on.left, y = el.top - on.top, middle: Seat = { x: x + room.w / 2, y: y + room.h / 2, side: Math.min(room.w, room.h) };
    // The small copy of a picture is on the device already. A larger one is cut from the whole.
    const n = side > 100 ? Math.min(11_000, Math.round(side * side / 6)) : 1400;
    void Promise.all(few.map((f) => setOf(f.idea, mode, n > 1400 ? 11_000 : n).then((set) => prefix(set, n, seedOf(f.idea.id))))).then((sets) => {
      const t = all.current; if (!live || !t) return; t.show(few.map((f, i) => ({ id: f.idea.id, set: sets[i]!, seat: { ...at[i]!, x: at[i]!.x + x, y: at[i]!.y + y }, hold: f.hold, inks: inksOf(f.ink) })), middle);
      if (!heard.current && few.length) { heard.current = true; feel('gather', t.rest); }
    });
    return () => { live = false; };
  }, [what, at, mode, room]);
  useEffect(() => { if (!made) { all.current?.turning(null); return; } let live = true; void document.fonts.load('700 40px Redaction').catch(() => {}).then(() => { if (live) all.current?.turning({ set: glyphGrains('O', 5200), inks: inksOf(made) }); }); return () => { live = false; }; }, [made, mode]);
  const press = (id: string | null) => () => all.current?.press(id);
  return <>
    <div className={st.stage}><canvas ref={canvas} className={s.canvas} aria-hidden /></div>
    <ul ref={slot} className={`${st.slot} ${s.pictures}`} aria-label={label} onPointerUp={press(null)} onPointerCancel={press(null)} onPointerLeave={press(null)}>
      {few.map((f, i) => { const p = at[i]; return p && <li key={f.idea.id} style={{ left: p.x - p.side / 2, top: p.y - p.side / 2, width: p.side, height: p.side }}><Link href={`/idea/${f.idea.id}`} aria-label={f.idea.title} title={f.idea.title} onPointerDown={press(f.idea.id)} onClick={(e) => { e.preventDefault(); let_go(f.idea.id, e.currentTarget); turn(() => go(`/idea/${f.idea.id}`)); }} /></li>; })}
    </ul>
  </>;
}
