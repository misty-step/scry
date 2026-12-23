import { useState, type FormEvent } from 'react';
import { Link, useLocation } from 'wouter';
import { since } from '../account/words';
import { now, tz, type Out } from '../lib/api';
import { useDo, useGet, useMe } from '../lib/data';
import { Button, IconButton } from '../ui/Button';
import { Input } from '../ui/Field';
import { Icon } from '../ui/Icon';
import { Menu } from '../ui/Menu';
import s from './bring.module.css';
import { many, some } from './words';

type Book = Out<'highlights'>['sources'][number];
const MANY = 12;
/** What someone marked in what they read, newest reading first. Nothing is made of it until they ask. */
export function Reading() {
  const { data: d } = useGet('highlights', {}, { every: (x) => (x?.readwise.job ? 1200 : false) }), me = useMe().data, [find, setFind] = useState(''), [want, setWant] = useState(false), job = useGet('receipt', { job: d?.readwise.job ?? '' }, { enabled: !!d?.readwise.job, every: 1200 }).data, sync = useDo('sync_readwise', { quiet: true }), part = useDo('disconnect_readwise', { quiet: true });
  if (!d) return <h1 tabIndex={-1}>What you have read</h1>;
  const { connected, needsToken, syncedAt } = d.readwise, words = find.trim().toLowerCase(), list = words ? d.sources.filter((b) => `${b.title} ${b.author}`.toLowerCase().includes(words)) : d.sources, fetching = !!d.readwise.job || sync.isPending, ask = !connected && (needsToken || want || !d.sources.length);
  return <>
    <div className={s.top}><h1 tabIndex={-1}>{d.sources.length ? 'What you have read' : 'Learn from what you mark'}</h1>{connected && <Menu items={[{ label: 'Fetch now', icon: 'download', disabled: fetching, run: () => sync.mutate({}) }, { label: 'Disconnect Readwise', icon: 'close', apart: true, run: () => part.mutate({}) }]}><IconButton icon="more" label="More" /></Menu>}</div>
    {connected ? <p role="status">{fetching ? job?.doing || 'Fetching highlights' : syncedAt ? `Readwise, fetched ${since(syncedAt, now(), me?.tz ?? tz)}` : 'Readwise is connected'}</p> : ask ? <Token again={needsToken} /> : <div className={s.quiet}><Button look="bare" onClick={() => setWant(true)}>Connect Readwise</Button></div>}
    {d.sources.length > MANY && <Input label="Find a book or article" placeholder="Find a book or article" value={find} onChange={(e) => setFind(e.target.value)} enterKeyHint="search" autoCorrect="off" />}
    {list.length > 0 ? <ul className={s.books}>{list.map((b) => <Row key={b.id} b={b} />)}</ul> : words ? <p>Nothing by that name.</p> : connected && !fetching && <p>There is nothing marked in Readwise yet. What you mark from now on arrives here within a day.</p>}
  </>;
}

function Row({ b }: { b: Book }) {
  const [, go] = useLocation(), [open, setOpen] = useState(false), marks = useGet('highlights', { source: b.id }, { enabled: open }).data?.sources[0]?.highlights, learn = useDo('learn_highlights', { quiet: true, done: ({ topic }) => go('/topic/' + topic) }), done = b.topic && !b.fresh;
  return <li className={s.book}><div><button type="button" aria-expanded={open} onClick={() => setOpen(!open)}><b><bdi>{b.title}</bdi></b><small>{[b.author, b.count ? some(b.count, 'highlight') : 'Notes'].filter(Boolean).join(', ')}</small></button>
    {done ? <Link href={'/topic/' + b.topic} aria-label={`Open ${b.title}`} className={s.open}><Icon name="forward" size={18} /></Link> : <Button size="small" busy={learn.isPending} onClick={() => learn.mutate({ source: b.id })}>{b.topic ? `Add ${many(b.fresh)} new` : 'Learn'}</Button>}</div>
    {open && marks && <ul className={s.marks}>{marks.map((m, i) => <li key={i} dir="auto">{m.text}{m.note && <small>{m.note}</small>}</li>)}</ul>}</li>;
}

/** The key someone copies from Readwise. It is sealed on the server and never shown again. */
function Token({ again }: { again: boolean }) {
  const [token, setToken] = useState(''), connect = useDo('connect_readwise', { quiet: true, done: () => setToken('') }), go = (e: FormEvent) => { e.preventDefault(); if (token.trim().length > 9) connect.mutate({ token: token.trim() }); };
  return <><p>{again ? 'Readwise no longer accepts the token it gave you. Paste a new one.' : 'Scry fetches what you marked in Readwise and looks for more every day. Nothing is made of it until you ask.'}</p>
    <form className={s.token} onSubmit={go}><a href="https://readwise.io/access_token" target="_blank" rel="noreferrer" className={s.link}>Get your token from Readwise</a><Input label="Your Readwise token" type="password" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="Paste it here" value={token} onChange={(e) => setToken(e.target.value)} /><Button type="submit" look="main" wide busy={connect.isPending} disabled={token.trim().length < 10}>Connect</Button></form></>;
}
