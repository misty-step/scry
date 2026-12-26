import { useState, type ReactNode } from 'react';
import type { IdeaFull, Question } from '../../shared/types';
import { useDo } from '../lib/data';
import { Button } from '../ui/Button';
import { Byline } from '../ui/Byline';
import { Input } from '../ui/Field';
import { Icon } from '../ui/Icon';
import { Rich } from '../ui/Rich';
import { changesOf, fieldsOf, kindOf, partsOf, remarksOf, type Fields } from './asking';
import { SaveOrNot, useDraft, Words } from './Words';
import s from './questions.module.css';

/** Every way this idea is asked. One that is opened can be changed, doubted or deleted. */
export function Questions({ i, onAside }: { i: IdeaFull; /** One was set aside, and will come back put right. */ onAside(): void }) {
  const [open, setOpen] = useState(''), [adding, setAdding] = useState(false), [notes, setNotes] = useState(new Map<string, string>()), [aside, setAside] = useState(new Map<string, string>());
  const remark = (doubts: { say: string }[], about?: Pick<Question, 'id' | 'prompt'>) => setNotes((had) => { const next = new Map(had); if (about) next.delete(about.id); for (const [id, say] of remarksOf(about ? doubts.map((d) => ({ say: /q_\w/.test(d.say) ? d.say : `“${about.prompt}” (${about.id}): ${d.say}` })) : doubts, i.questions)) next.set(id, say); return next; });
  return <section className={s.questions}>
    <h2>Questions</h2>
    <ul>{i.questions.map((q) => <One key={q.id} q={q} open={open === q.id} onOpen={() => setOpen(open === q.id ? '' : q.id)} note={aside.get(q.id) === JSON.stringify(q) ? 'Set aside until it is put right.' : (notes.get(q.id) ?? '')} onSaved={(d) => remark(d, q)} onDoubt={() => { setAside(new Map(aside).set(q.id, JSON.stringify(q))); onAside(); }} />)}</ul>
    {adding ? <New idea={i.id} onEnd={() => setAdding(false)} onAdded={(q, doubts) => { remark(doubts, q); setOpen(q.id); }} /> : <Button size="small" className={s.add} onClick={() => setAdding(true)}>Add a question</Button>}
  </section>;
}

function One({ q, open, onOpen, note, onSaved, onDoubt }: { q: Question; open: boolean; onOpen(): void; note: string; onSaved(doubts: { say: string }[]): void; onDoubt(): void }) {
  const [wrong, setWrong] = useState(''), edit = useDo('edit'), remove = useDo('remove'), listed = q.body.kind === 'choose' || q.body.kind === 'order';
  const words = useDraft(fieldsOf(q), (changed, done) => { const to = changesOf(q, changed as Fields); if (typeof to === 'string') { setWrong(to); return; } setWrong(''); if (!Object.keys(to).length) { done(); return; } edit.mutate({ id: q.id, ...to }, { onSuccess: (r) => { done(); onSaved(r.doubts); } }); });
  return <li className={s.one} data-open={open || undefined}>
    {words.on ? <div className={s.form} onKeyDown={words.keys}>
      <Fields q={q} words={words} />
      {wrong && <p className={s.note} role="alert">{wrong}</p>}
      <SaveOrNot busy={edit.isPending} any={words.any} onSave={words.done} onStop={() => { setWrong(''); words.stop(); }} />
    </div> : <>
      <button type="button" className={s.ask} aria-expanded={open} onClick={onOpen}><span><span className={s.says}>{q.prompt}</span><span className={s.answer} data-off={(open && listed) || undefined}>{q.answer}</span></span><Icon name="down" size={19} /></button>
      {note && <p className={s.note} role="status">{note}</p>}
      <div className={s.more} data-on={open || undefined} inert={!open}><div>
        <Rest q={q} />
        <div className={s.by}><span>{kindOf(q)}</span><Byline by={q.madeBy} at={q.createdAt} id={q.id} /></div>
        <Acts q={q} onEdit={words.begin} onDelete={() => remove.mutate({ ids: [q.id] })} busy={remove.isPending} onDoubt={onDoubt} />
      </div></div>
    </>}
  </li>;
}

/** What is not said by the question and its answer alone. */
function Rest({ q }: { q: Question }) {
  const b = q.body, parts = partsOf(q);
  return <>
    {b.kind === 'choose' && <ul className={s.options}>{b.options.map((o, n) => <li key={n} data-right={n === b.right || undefined}><Rich text={o.text} noLinks />{o.note && <small><Rich text={o.note} noLinks /></small>}</li>)}</ul>}
    {b.kind === 'order' && <ol className={s.steps}>{b.items.map((t) => <li key={t}><span><Rich text={t} noLinks /></span></li>)}</ol>}
    {b.kind === 'recall' && parts.length > 0 && <ul className={s.options}>{parts.map((p, n) => <li key={n} data-right={p.core || undefined}>{p.says}</li>)}</ul>}
    {q.why && <p className={s.why}>{q.why}</p>}
  </>;
}

/** Edit, doubt, delete. Saying what is wrong helps to put it right, but nobody has to. */
function Acts({ q, onEdit, onDelete, onDoubt, busy }: { q: Question; onEdit(): void; onDelete(): void; onDoubt(): void; busy: boolean }) {
  const [why, setWhy] = useState<string | null>(null), doubt = useDo('doubt', { done: () => { setWhy(null); onDoubt(); } }), send = () => { if (!doubt.isPending) doubt.mutate({ question: q.id, why: why ?? '' }); };
  if (why !== null) return <div className={s.doubt}><Input label="What is wrong with it?" placeholder="What is wrong with it?" autoFocus value={why} maxLength={500} onChange={(e) => setWhy(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) send(); else if (e.key === 'Escape') { e.stopPropagation(); setWhy(null); } }} /><div className={s.acts}><Button size="small" onClick={() => setWhy(null)}>Cancel</Button><Button size="small" look="main" busy={doubt.isPending} onClick={send}>Set aside</Button></div></div>;
  return <div className={s.acts}><Button size="small" onClick={onEdit}>Edit</Button><Button size="small" onClick={() => setWhy('')}>It is wrong</Button><Button size="small" busy={busy} onClick={onDelete}>Delete</Button></div>;
}

type Draft = ReturnType<typeof useDraft<Fields>>;
/** Its words as they are changed. The filled dot is the right choice; tap another to make that the right one. */
function Fields({ q, words }: { q: Question; words: Draft }) {
  const f = fieldsOf(q), has = (k: string) => k in f, of = (k: string, label: string, more = {}) => <Words key={k} label={label} className={s.field} {...words.of(k)} {...more} />, all = (at: string) => Object.keys(f).filter((k) => k[0] === at && /\d/.test(k)), right = words.of('right');
  return <>
    {of('prompt', 'The question', { first: true, className: `${s.field} ${s.prompt}` })}
    {q.body.kind === 'choose' && all('o').map((k, n) => <div key={k} className={s.option}><Mark on={right.draft === String(n)} label={`Choice ${n + 1} is the right one`} onPick={() => right.onChange(String(n))} /><div>{of(k, `Choice ${n + 1}`, { one: true })}{of(`n${n}`, 'What it really is', { one: true, className: `${s.field} ${s.small}` })}</div></div>)}
    {q.body.kind === 'order' && all('o').map((k, n) => <div key={k} className={s.option}><span className={s.nth}>{n + 1}</span>{of(k, `Step ${n + 1}`, { one: true })}</div>)}
    {has('answer') && of('answer', 'The answer')}
    {has('value') && <Labelled label={`The number it is checked against${q.body.kind === 'estimate' && q.body.unit ? `, in ${q.body.unit}` : ''}`}>{of('value', 'The number', { one: true })}</Labelled>}
    {has('p0') && <Labelled label="A right answer says">{all('p').map((k, n) => of(k, n === all('p').length - 1 ? 'And this' : `Part ${n + 1}`, { one: true }))}</Labelled>}
    {of('why', 'Shown with the answer', { className: `${s.field} ${s.small}` })}
  </>;
}
const Labelled = ({ label, children }: { label: string; children: ReactNode }) => <div className={s.labelled}><span>{label}</span>{children}</div>;
const Mark = ({ on, label, onPick }: { on: boolean; label: string; onPick(): void }) => <button type="button" role="radio" aria-checked={on} aria-label={label} className={s.mark} data-on={on || undefined} onClick={onPick} />;

const BLANK: Fields = { prompt: '', answer: '', why: '' };
function New({ idea, onEnd, onAdded }: { idea: string; onEnd(): void; onAdded(q: Pick<Question, 'id' | 'prompt'>, doubts: { say: string }[]): void }) {
  const [f, setF] = useState(BLANK), add = useDo('write_question'), ready = !!f.prompt!.trim() && !!f.answer!.trim(), save = () => { if (ready && !add.isPending) add.mutate({ idea, prompt: f.prompt!.trim(), answer: f.answer!.trim(), why: f.why!.trim() }, { onSuccess: (r) => { onEnd(); onAdded({ id: r.question, prompt: f.prompt!.trim() }, r.doubts); } }); };
  const of = (k: string, label: string, more = {}) => <Words label={label} className={s.field} value="" draft={f[k]} onChange={(v) => setF({ ...f, [k]: v })} {...more} />;
  return <div className={`${s.one} ${s.form}`} onKeyDown={(e) => { if (e.nativeEvent.isComposing) return; if (e.key === 'Escape') { e.stopPropagation(); if (!f.prompt && !f.answer && !f.why) onEnd(); } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); } }}>
    {of('prompt', 'The question', { first: true, className: `${s.field} ${s.prompt}` })}{of('answer', 'The answer')}{of('why', 'Shown with the answer', { className: `${s.field} ${s.small}` })}
    <SaveOrNot busy={add.isPending} any={ready} onSave={save} onStop={onEnd} />
  </div>;
}
