import { useState, type CSSProperties, type ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import { nameOf, type Brought } from '../../shared/bring';
import { partOf } from '../account/words';
import { useDo, useGet, useMe } from '../lib/data';
import { useKeys } from '../study/keys';
import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { toast } from '../ui/Toast';
import s from './bring.module.css';
import { headline, many, some } from './words';

/** What came, what did not and why, and one button to begin. Everything below that is an offer that can wait. */
export function Receipt({ r, others }: { r: Brought; others: string[] }) {
  const [, go] = useLocation(), h = headline(r), undo = useDo('undo', { quiet: true }), failed = r.state === 'failed', here = !r.undone && !failed && (r.ideas > 0 || r.topics.length > 0 || r.kind === 'hard'), to = r.topics.length === 1 ? '/study/' + r.topics[0]!.id : '/', reading = r.kind === 'readwise';
  const act: [string, () => void] = here ? ['Start studying', () => go(to)] : reading && !failed ? ['See what you marked', () => go('/bring?reading')] : ['Bring something else', () => go('/bring')]; useKeys({ Enter: act[1] });
  // The picture has said how many ideas already, and one question each goes without saying.
  const came = r.brought.filter((b) => b.n !== h.n || !(b.is === 'ideas' || b.is === 'here' || b.is === 'back' || (b.is === 'questions' && r.kind !== 'anki'))), dock = <div className={s.dock}><Button look="main" wide onClick={act[1]}>{act[0]}</Button></div>;
  // Both lists stand under one another as on paper, however long the longest number is.
  const digits = Math.max(1, ...[...came, ...r.left].map((l) => many(l.n).length));
  return <div className={s.receipt} style={{ '--n': digits } as CSSProperties}>
    <h1 tabIndex={-1}>{failed ? 'It did not come in' : <>{h.n > 0 && !r.undone && <span className={s.count}>{many(h.n)} </span>}{h.says}</>}</h1>
    {(failed ? r.error : h.then) && <p>{failed ? r.error : h.then}</p>}
    {!r.undone && <>
      {r.kind === 'hard' ? <ul className={s.looked}>{r.looked.map((l) => <li key={l.id}><Link href={'/idea/' + l.id}><b dir="auto">{l.title}</b><span>{l.says}</span></Link></li>)}</ul> : came.length > 0 && <ul className={s.came}>{came.map((b) => <li key={b.is}><b>{many(b.n)}</b><span>{b.say}</span></li>)}</ul>}
      {!failed && r.kind !== 'hard' && !reading && (r.left.length ? <section className={s.left}><h2>What did not come</h2><ul>{r.left.map((l) => (l.waits && r.covered ? <Covered key={l.say} job={r.id} n={r.covered.n} micros={r.covered.micros} /> : <Why key={l.say} {...l} />))}</ul></section> : r.ideas > 0 && <p className={s.all}>Nothing was left behind.</p>)}
      {dock}
      <Offers r={r} />
      {r.topics.length > 0 && r.kind !== 'hard' && <Topics list={r.topics} />}
      {others.length > 0 && <Others ids={others} />}
    </>}
    {r.undone && dock}
    <div className={s.quiet}>{r.event > 0 && !r.undone && <Button look="bare" busy={undo.isPending} onClick={() => undo.mutate({ event: r.event })}>Take it out again</Button>}{act[0] !== 'Bring something else' && <Link href="/bring" className={s.link}>Bring something else</Link>}</div>
  </div>;
}

/** One reason, and which ones it was. */
const Why = ({ say, n, examples }: Brought['left'][number]) => <li>{examples.length ? <details><summary><b>{many(n)}</b><span>{say}</span><Icon name="down" size={18} /></summary><ul>{examples.map((e) => <li key={e}><bdi>{e}</bdi></li>)}{n > examples.length && <li>and {many(n - examples.length)} more</li>}</ul></details> : <div><b>{many(n)}</b><span>{say}</span></div>}</li>;

/** Pictures whose answers are under their labels: the one thing left out that can still come. */
function Covered({ job, n, micros }: { job: string; n: number; micros: number }) {
  const [, go] = useLocation(), me = useMe().data, share = me ? micros / Math.max(1, me.plan.allowance) : 0, read = useDo('read_covered', { quiet: true, done: (out) => go('/bring?job=' + out.job) });
  return <li className={s.waits}><div><b>{many(n)}</b><span>{n === 1 ? 'picture with covered labels. Scry can read it and ask about every part, with the history it had.' : 'pictures with covered labels. Scry can read them and ask about every part, with the history they had.'}{share >= 0.05 && ` That takes ${partOf(share, 1)} of what it can make for you this month.`}<Button size="small" busy={read.isPending} onClick={() => read.mutate({ job })}>{n === 1 ? 'Read it' : 'Read them'}</Button></span></div></li>;
}

/** What Scry could do with what came. Nothing here happens unless it is pressed. */
function Offers({ r }: { r: Brought }) {
  const [, go] = useLocation(), over = useDo('look_over', { quiet: true, done: ({ job }) => go('/bring?job=' + job) }), learn = useDo('learn_highlights', { quiet: true, done: ({ topic }) => go('/topic/' + topic) }), m = r.minutes, needs = m ? Math.min(240, Math.ceil(m.needs / 5) * 5) : 0, prefs = useDo('set_prefs', { quiet: true, done: () => toast({ say: `${needs} minutes a day from now on` }) }), list: ReactNode[] = [];
  if (m && needs > m.now) list.push(<Offer key="minutes" name={`${needs} minutes a day`} note={`That is what these ask for. ${m.before ? `You gave Anki ${m.before}, and Scry has ${m.now}.` : `Scry has ${m.now}.`}`} act="Set it" busy={prefs.isPending} run={() => prefs.mutate({ minutes: needs })} />);
  if (r.hard) { const some = r.hard.ideas, all = r.hard.n === some.length; list.push(<Offer key="hard" name={r.hard.n === 1 ? 'One you keep missing' : `${many(r.hard.n)} you keep missing`} note={`Scry can say what makes ${r.hard.n === 1 ? 'it' : all ? 'each one' : `the worst ${some.length}`} hard and add another way of asking. Your own ${r.hard.n === 1 ? 'question stays' : 'questions stay'}.`} act={r.hard.n === 1 ? 'Look it over' : 'Look them over'} busy={over.isPending} run={() => over.mutate({ ideas: some.map((i) => i.id) })} />); }
  for (const p of r.pages.list.slice(0, 3)) list.push(<Offer key={p.id} name={p.title} note={`${some(p.words, 'word')} to learn from`} act="Learn" busy={learn.isPending && learn.variables?.source === p.id} run={() => learn.mutate({ source: p.id })} />);
  if (r.pages.n > 3) list.push(<li key="pages"><Link href="/bring?reading" className={s.link}>{`All ${many(r.pages.n)} pages`}</Link></li>);
  return list.length ? <ul className={s.offers}>{list}</ul> : null;
}
const Offer = ({ name, note, act, run, busy }: { name: string; note: string; act: string; run(): void; busy: boolean }) => <li className={s.offer}><b><bdi>{name}</bdi></b><Button size="small" busy={busy} onClick={run}>{act}</Button><small>{note}</small></li>;

const FEW = 6;
function Topics({ list }: { list: Brought['topics'] }) {
  const [all, setAll] = useState(false), shown = all || list.length <= FEW + 1 ? list : list.slice(0, FEW);
  return <section className={s.topics}>{list.length > 1 && <h2>{some(list.length, 'topic')}</h2>}<ul className={s.ways}>{shown.map((t) => <li key={t.id}><Link href={'/topic/' + t.id}><span><bdi>{t.title}</bdi></span><i>{many(t.ideas)}</i><Icon name="forward" size={18} /></Link></li>)}</ul>{shown.length < list.length && <Button look="bare" onClick={() => setAll(true)}>{`Show ${many(list.length - shown.length)} more`}</Button>}</section>;
}
/** What came along in the same handful. */
function Others({ ids }: { ids: string[] }) {
  const list = useGet('imports', {}, { every: (d) => (d?.imports.some((i) => ids.includes(i.id) && (i.state === 'waiting' || i.state === 'running')) ? 1500 : false) }).data?.imports.filter((i) => ids.includes(i.id)) ?? []; if (!list.length) return null;
  return <section className={s.topics}><h2>Brought with it</h2><ul className={s.ways}>{list.map((i) => <li key={i.id}><Link href={'/bring?job=' + i.id}><span>{nameOf(i.name)}</span><i>{i.state === 'done' ? some(i.ideas, 'idea') : i.state === 'failed' ? 'It did not come in' : 'Coming in now'}</i><Icon name="forward" size={18} /></Link></li>)}</ul></section>;
}
