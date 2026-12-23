import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'wouter';
import type { Field, Inside } from '../../shared/bring';
import { Pick } from '../account/parts';
import { useDo, useGet } from '../lib/data';
import { useKeys } from '../study/keys';
import { Button } from '../ui/Button';
import { Switch } from '../ui/Field';
import s from './bring.module.css';
import { many, some } from './words';

const IS: { value: Field; label: string }[] = [{ value: 'question', label: 'Question' }, { value: 'answer', label: 'Answer' }, { value: 'note', label: 'Note' }, { value: 'section', label: 'Section' }, { value: 'tags', label: 'Tags' }, { value: 'none', label: 'Leave out' }];

/** What is in a file, before any of it comes in: how many questions, three of them as they will be asked, and what each column was taken for. */
export function Look({ file, onCount }: { file: string; onCount(n: number): void }) {
  const [, go] = useLocation(), [how, setHow] = useState<{ columns?: Field[]; heading?: boolean }>({}), [title, setTitle] = useState<string | null>(null), { data, error, isFetching } = useGet('preview', { file, ...how }, { stale: Infinity }), d: Inside | undefined = data;
  const into = useDo('import', { quiet: true, done: ({ job }) => go('/bring?job=' + job, { replace: true }) }), learn = useDo('add', { quiet: true, done: ({ topic }) => go('/topic/' + topic, { replace: true }) }), busy = into.isPending || learn.isPending;
  const asks = d?.kind === 'cards' ? d.count : 0, name = title ?? d?.title ?? '', bring = () => { if (d && !busy) into.mutate({ file, ...how, ...(name.trim() ? { title: name.trim() } : {}) }); }, act = d?.kind === 'prose' ? () => { if (!busy) learn.mutate({ files: [file] }); } : asks || d?.kind === 'anki' || d?.kind === 'scry' ? bring : undefined;
  useEffect(() => { onCount(asks); return () => onCount(0); }, [asks]); useKeys({ Enter: act, Escape: () => go('/bring') });
  if (error) return <Wrong say={error.message} />; if (!d) return <h1 className={s.late} tabIndex={-1}>Opening it</h1>;
  if (d.kind === 'unknown') return <Wrong say="There is nothing in it to ask about." />;
  return <>
    <h1 className="sr" tabIndex={-1}>{name}</h1><Name value={name} onChange={setTitle} />
    <p>{d.kind === 'prose' ? `${d.count ? some(d.count, 'word') : 'Something to read'}, and no questions yet. Scry can make some from it.` : asks ? 'This is how they will be asked.' : 'All of it comes in at once.'}</p>
    {d.examples.length > 0 && <ul className={s.asked} data-busy={isFetching || undefined}>{d.examples.map((e, i) => <li key={i} dir="auto"><p>{e.prompt}</p><small><bdi>{e.answer}</bdi></small></li>)}</ul>}
    {d.columns.length > 1 && <section className={s.columns}><h2>Columns</h2>
      {d.columns.map((c, i) => c.values.length > 0 && <div key={i} className={s.column}><span>{d.heading && c.name ? c.name : `Column ${i + 1}`}<small>{c.values.join(', ')}</small></span><Pick label={`What ${c.name || `column ${i + 1}`} is`} value={c.is} options={IS} onChange={(v) => setHow({ ...how, columns: d.columns.map((x, k) => (k === i ? (v as Field) : v !== 'none' && (v === 'question' || v === 'answer') && x.is === v ? 'none' : x.is)) })} /></div>)}
      <label className={s.column}><span>The first line names the columns</span><Switch label="The first line names the columns" on={d.heading} onChange={(heading) => setHow({ heading })} /></label>
    </section>}
    {(d.left.length > 0 || d.pages > 0) && <ul className={s.came}>{d.left.map((l) => <li key={l.say}><b>{many(l.n)}</b><span>{l.say}</span></li>)}{d.kind === 'cards' && d.pages > 0 && <li><b>{many(d.pages)}</b><span>{d.pages === 1 ? 'page of notes, kept to learn from' : 'pages of notes, kept to learn from'}</span></li>}</ul>}
    <div className={s.dock}><Button look="main" wide busy={busy} disabled={!act} onClick={act}>{d.kind === 'prose' ? 'Learn it' : asks ? `Bring in ${some(asks, 'question')}` : 'Bring it in'}</Button></div>
    <div className={s.quiet}><Link href="/bring" className={s.link}>Choose something else</Link></div>
  </>;
}
const Wrong = ({ say }: { say: string }) => <><h1 tabIndex={-1}>That will not do</h1><p role="alert">{say}</p><div className={s.quiet}><Link href="/bring" className={s.link}>Choose something else</Link></div></>;

/** What it will be called. It reads as a title, and can be typed over. */
function Name({ value, onChange }: { value: string; onChange(v: string): void }) {
  const box = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => { const el = box.current!; el.style.height = '0'; el.style.height = el.scrollHeight + 'px'; }, [value]);
  return <textarea ref={box} dir="auto" className={s.name} rows={1} maxLength={120} aria-label="What to call it" value={value} onChange={(e) => onChange(e.target.value.replace(/\n/g, ' '))} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.blur(); } }} />;
}
