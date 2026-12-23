import { useRef, useState } from 'react';
import { Link } from 'wouter';
import { nameOf } from '../../shared/bring';
import { now, tz, type Problem } from '../lib/api';
import { useGet, useMe } from '../lib/data';
import { isTouch } from '../lib/look';
import { since } from '../account/words';
import { useKeys } from '../study/keys';
import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { FromAnki } from './FromAnki';
import s from './bring.module.css';
import { picked } from './files';
import { Paste } from './Paste';
import { hand } from './way';
import { some } from './words';

/** Nothing chosen yet: one button that takes anything, and the places people keep what they know. */
export function Start({ over, wrong }: { over: boolean; wrong: Problem | null }) {
  const files = useRef<HTMLInputElement>(null), folder = useRef<HTMLInputElement>(null), [open, setOpen] = useState<'anki' | 'paste' | null>(null), touch = isTouch(), me = useMe().data;
  const before = useGet('imports', {}, { every: (d) => (d?.imports.some((i) => i.state === 'waiting' || i.state === 'running') ? 2000 : false) }).data?.imports ?? [], pick = () => files.current?.click();
  useKeys({ Enter: pick });
  const take = (e: React.ChangeEvent<HTMLInputElement>) => { const given = picked(e.target.files ?? []); e.target.value = ''; setOpen(null); hand(given); };
  return <>
    <h1 tabIndex={-1}>{over ? 'Let go' : 'Bring what you have'}</h1>
    <p role={wrong ? 'alert' : undefined} data-wrong={wrong ? '' : undefined}>{wrong ? [wrong.message, wrong.fix].filter(Boolean).join(' ') : touch ? 'An Anki collection, a spreadsheet, your notes, a photo of a page.' : 'Drop an Anki collection, a spreadsheet, a folder of notes or a photo of a page anywhere here.'}</p>
    <Button look="main" wide onClick={pick}>Choose files</Button>
    {/* No list of types: a phone greys out what it does not know, and it does not know Anki's. */}
    <input ref={files} type="file" multiple hidden onChange={take} /><input ref={(el) => { folder.current = el; el?.setAttribute('webkitdirectory', ''); }} type="file" hidden onChange={take} />
    <ul className={s.ways}>
      <li><button type="button" onClick={() => setOpen('anki')}><span>Anki</span><Icon name="forward" size={18} /></button></li>
      <li><Link href="/bring?reading"><span>Readwise</span><i>{me?.readwise.connected ? 'Connected' : ''}</i><Icon name="forward" size={18} /></Link></li>
      <li><button type="button" onClick={() => setOpen('paste')}><span>Paste text</span><Icon name="forward" size={18} /></button></li>
      {!touch && <li><button type="button" onClick={() => folder.current?.click()}><span>A folder</span><Icon name="forward" size={18} /></button></li>}
    </ul>
    {before.length > 0 && <section className={s.before}><h2>Brought before</h2><ul className={s.ways}>{before.slice(0, touch ? 2 : 3).map((i) => <li key={i.id}><Link href={'/bring?job=' + i.id}><span>{i.kind === 'readwise' || i.kind === 'hard' || i.kind === 'covered' ? cap(i.name) : nameOf(i.name)}<small>{i.state === 'waiting' || i.state === 'running' ? 'Coming in now' : i.state === 'failed' ? 'It did not come in' : i.undone ? 'Taken out again' : i.ideas ? some(i.ideas, 'idea') : 'Nothing new'}, {since(i.at, now(), me?.tz ?? tz)}</small></span><Icon name="forward" size={18} /></Link></li>)}</ul></section>}
    <FromAnki open={open === 'anki'} onClose={() => setOpen(null)} onPick={pick} />
    <Paste open={open === 'paste'} onClose={() => setOpen(null)} />
  </>;
}
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
