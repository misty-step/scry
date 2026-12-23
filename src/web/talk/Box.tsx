import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useLocation } from 'wouter';
import type { TopicCard } from '../../shared/types';
import { hand } from '../bring/handed';
import { Problem, upload } from '../lib/api';
import { client, useMe } from '../lib/data';
import { isTouch } from '../lib/look';
import { Button, IconButton } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { Menu } from '../ui/Menu';
import { Say, type SayHandle } from '../ui/Say';
import s from './box.module.css';
import { isApplePhone } from './ear';
import { FileGlyph } from './glyphs';
import { LONG_TEXT, MOST, named, useFiles, type Attached } from './files';
import { giveBack, given, type Given } from './given';
import { Mic, type MicHandle } from './Mic';
import { flush, forget, keep, useWaiting, type Kept } from './outbox';
import { spent, type About, type Added, type Thread } from './thread';

/** Spoken words are shown for this long before they go. It still listens meanwhile, so going on talking goes on with the sentence, and a touch keeps the words for mending. */
const BEAT = 1300;
/** The box put on screen last takes what is dropped or pasted anywhere on the page. */
const boxes: object[] = [];
interface Note { say: string; act?: { label: string; run(): void } }

/** Where everything is said to Scry: typed, spoken, pasted, photographed or dropped. The composer and the Ask sheet share it. */
export function Box({ thread, about, placeholder, focus = 0, onType, onAdded }: { thread: Thread; about?: About; placeholder: string; /** Begin typing here, and again whenever this changes. */ focus?: boolean | number; onType?(text: string): void; /** Something new will be learned from what they said. */ onAdded(it: Added): void }) {
  const [text, setText] = useState(''), [going, setGoing] = useState(''), [over, setOver] = useState(false), [note, setNote] = useState<Note | null>(null);
  // What is being said, as far as it has been understood, and whether it is about to go.
  const [heard, setHeard] = useState({ text: '', settled: false }), [listening, setListening] = useState(false), mic = useRef<MicHandle>(null), mend = useRef(false);
  const files = useFiles(), field = useRef<HTMLDivElement>(null), box = useRef<SayHandle>(null), picker = useRef<HTMLInputElement>(null), line = useRef(Promise.resolve()), sent = useRef(new Set<number>()), aloud = useMe().data?.prefs.readAloud ?? false, [, open] = useLocation();
  const waiting = useWaiting().filter((k) => !about?.answer || k.about?.answer === about.answer), idle = files.list.filter((a) => !sent.current.has(a.key));
  /** What the server would not do, with the way out of it. */
  const refused = (p: Problem) => setNote({ say: [p.message, p.fix].filter(Boolean).join(' '), ...(spent(p) ? { act: { label: 'See your plan', run: () => open('/settings/plan') } } : {}) });
  const type = (v: string) => { setText(v); setNote(null); onType?.(v); }, value = text || heard.text || going, beside = idle.length > 0 && (listening || !value);

  function send(say = text.trim(), spoken = false) {
    const bag = idle.map((a) => a.key); if (!say && !bag.length) return;
    type(''); setGoing(say); for (const key of bag) sent.current.add(key); if (isTouch()) box.current?.blur();
    line.current = line.current.then(() => deliver(say, bag, spoken || aloud));
  }
  /** Files first, then the words. What cannot go now is kept on the device; what was refused goes back into the box. */
  async function deliver(say: string, keys: number[], spoken: boolean) {
    let bag: Attached[] = [];
    try {
      bag = await files.settled(keys); const bad = bag.find((a) => a.problem)?.problem; if (bad) throw bad;
      const { added } = await thread.send({ say, about, spoken, files: bag.map((a) => a.id!), names: bag.map((a) => a.name) });
      files.remove(keys); if (added) onAdded(added);
    } catch (e) {
      const p = e instanceof Problem ? e : new Problem('broken', 'That did not go through.', 'Try again.');
      if (p.code === 'offline') { await keep({ say, about, files: bag.map(({ name, id, blob }) => ({ name, id, blob })) }); files.remove(keys); }
      else { setText((now) => [say, now].filter(Boolean).join('\n')); refused(p); }
    } finally { for (const key of keys) sent.current.delete(key); setGoing(''); }
  }

  const latest = useRef({ take, type, about, thread, onAdded, text, idle: idle.length }); latest.current = { take, type, about, thread, onAdded, text, idle: idle.length };
  useLayoutEffect(() => { if (focus) box.current?.focus(); }, [focus]);

  /** Anything that is not typed: files, pictures, a link, a long text. */
  function take(got: File[], words = ''): boolean {
    // A deck holds its questions already, so there is nothing to say about it: it goes straight in, unless that would lose what is not sent yet.
    const bring = () => { hand(got); open('/bring'); };
    if (got.some((f) => /\.(apkg|colpkg)$/i.test(f.name))) { if (value || idle.length || about?.answer) setNote({ say: 'That is an Anki deck.', act: { label: 'Bring it in', run: bring } }); else bring(); return true; }
    const over = got.length ? Math.max(0, got.length + files.list.length - MOST) : 0;
    // Photographs of a whole chapter become one topic where things are brought in.
    if (over && got.every((f) => /^image\/|pdf$/.test(f.type))) { setNote({ say: 'One message takes twelve files.', act: { label: `Bring in all ${got.length}`, run: bring } }); return true; }
    if (got.length) { setNote(over ? { say: `One message takes twelve files. ${over === 1 ? 'The last one was' : `The last ${over} were`} left out.` } : null); files.add(got.slice(0, got.length - over)); }
    if (!got.length && words.length > LONG_TEXT) { files.add([new File([words], `${words.trim().split('\n')[0]!.slice(0, 48).replace(/[\\/:]/g, ' ')}.txt`, { type: 'text/plain' })]); return true; }
    return got.length > 0;
  }
  useEffect(() => {
    const me = {}; boxes.push(me); const mine = () => boxes.at(-1) === me; let own = false, leave = 0;
    const paste = (e: ClipboardEvent) => {
      const at = e.target as Element | null, here = field.current?.contains(at) ?? false; if (!mine() || (!here && at?.closest?.('input, textarea, [contenteditable]'))) return;
      const words = e.clipboardData?.getData('text/plain') ?? '', got = [...(e.clipboardData?.files ?? [])];
      // A spreadsheet sends a picture of itself along with its text. The text is what they copied.
      const picture = got.length > 0 && words.trim() && !got.some((f) => words.includes(f.name));
      if (latest.current.take(picture ? [] : got, words)) e.preventDefault(); else if (!here && words) { e.preventDefault(); setText((t) => [t, words].filter(Boolean).join(' ')); box.current?.focus(); }
    };
    // Something dragged from this very page is not being given to Scry.
    const start = () => { own = true; }, end = () => { own = false; }, fits = (e: DragEvent) => !own && mine() && !!e.dataTransfer?.types.some((t) => t === 'Files' || t === 'text/uri-list');
    const hover = (e: DragEvent) => { if (!fits(e)) return; e.preventDefault(); clearTimeout(leave); leave = window.setTimeout(() => setOver(false), 200); setOver(true); };
    const drop = (e: DragEvent) => { if (!fits(e)) return; e.preventDefault(); setOver(false); const got = [...e.dataTransfer!.files]; if (!latest.current.take(got)) setText((t) => [t, e.dataTransfer!.getData('text/uri-list').split('\n')[0]].filter(Boolean).join(' ')); box.current?.focus(); };
    addEventListener('paste', paste); addEventListener('dragstart', start); addEventListener('dragend', end); addEventListener('dragenter', hover); addEventListener('dragover', hover); addEventListener('drop', drop);
    return () => { boxes.splice(boxes.indexOf(me), 1); clearTimeout(leave); removeEventListener('paste', paste); removeEventListener('dragstart', start); removeEventListener('dragend', end); removeEventListener('dragenter', hover); removeEventListener('dragover', hover); removeEventListener('drop', drop); };
  }, []);

  // Shared from another app: it is put in the box as if it were pasted, for a word more or to be sent as it is.
  // An empty library has a page of its own, with another box, and shows it only once it knows. What this one has not sent by then is for that one.
  useEffect(() => {
    let had: Given | null = null, text = '', gone = false;
    void given().then((it) => { if (!it) return; if (gone) return giveBack(it); had = it; if (it.files.length) latest.current.take(it.files); if (it.say && !latest.current.take([], it.say)) latest.current.type((text = it.say)); box.current?.focus(); });
    return () => { gone = true; if (had && latest.current.text === text && (text || latest.current.idle)) giveBack(had); };
  }, []);

  // What was kept while offline goes as soon as it can, one after another, and is answered here.
  const some = waiting.length > 0;
  useEffect(() => {
    if (!some) return;
    const go = () => void flush((k) => { const here = latest.current.about?.answer; return !here || k.about?.answer === here; }, async (k) => {
      const { thread, onAdded } = latest.current, message = { say: k.say, about: k.about, files: await Promise.all(k.files.map(async (f) => f.id ?? (await upload(named(f.blob, f.name))).id)), names: k.files.map((f) => f.name) };
      try { const { added } = await thread.send(message); if (added) onAdded(added); await thread.settled(); } catch (e) { if (e instanceof Problem && e.code === 'offline') throw e; thread.failed(message, e); }
    });
    go(); addEventListener('online', go); const again = setInterval(go, 20_000); return () => { removeEventListener('online', go); clearInterval(again); };
  }, [some]);

  const pick = (kind: 'camera' | 'photos' | 'files') => { const el = picker.current!; el.accept = kind === 'files' ? '' : 'image/*'; el.toggleAttribute('capture', kind === 'camera'); if (kind === 'camera') el.setAttribute('capture', 'environment'); el.click(); };
  // An iPhone asks "camera, photos or files" by itself, and a computer has only files.
  const clip = isTouch() && !isApplePhone() ? <Menu side="top" align="start" items={[{ label: 'Camera', run: () => pick('camera') }, { label: 'Photos', run: () => pick('photos') }, { label: 'Files', run: () => pick('files') }]}><IconButton icon="attach" label="Attach" /></Menu> : <IconButton icon="attach" label="Attach" onClick={() => pick('files')} />;
  // Without a connection a file is not at fault: it goes along with the message, later.
  const bad = idle.find((a) => a.problem && a.problem.code !== 'offline')?.problem;
  const enter = (e: KeyboardEvent) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !value.trim() && idle.length && (e.target as Element).matches('textarea')) { e.preventDefault(); send(); } };
  /** Typing takes over from talking, and starts afresh after something that is on its way. */
  const change = (v: string) => { if (listening) mic.current?.drop(); type(!text && !heard.text && going ? (v.startsWith(going) ? v.slice(going.length).trimStart() : '') : v); };

  return <div className={s.box}>
    {waiting.length > 0 && <div className={s.waiting}><ul>{waiting.map((k) => <Waiting key={k.at} k={k} />)}</ul><p role="status">{waiting.length > 1 ? 'These go' : 'Goes'} when you’re back online</p></div>}
    {note && <p className={s.note} role="alert">{note.say}{note.act && <Button look="bare" size="small" onClick={note.act.run}>{note.act.label}</Button>}</p>}
    <div className={s.field} data-going={(going && !text && !heard.text) || undefined} data-hearing={(heard.text && !heard.settled) || undefined} data-beside={beside || undefined} data-over={over || undefined} ref={field} onKeyDown={enter} onPointerDown={(e) => { if (listening && (e.target as Element).matches('textarea')) { mend.current = true; mic.current?.done(); } }}>
      {files.list.length > 0 && <ul className={s.chips}>{files.list.map((a) => <Chip key={a.key} a={a} onRemove={() => files.remove([a.key])} onAgain={() => files.again(a.key)} />)}{bad && <li className={s.why} role="alert">{[bad.message, bad.fix].filter(Boolean).join(' ')}</li>}</ul>}
      <Say ref={box} value={value} onChange={change} onSend={() => (listening ? mic.current?.done() : send())} placeholder={over ? 'Drop it anywhere' : idle.length ? 'Add a note' : placeholder} label={placeholder}
        before={<span className={s.before} onClick={(e) => e.stopPropagation()}>{clip}</span>}
        mic={idle.length > 0 && <button type="button" className={s.send} aria-label="Send" onClick={(e) => { e.stopPropagation(); send(); }}><Icon name="send" /></button>} />
      {(listening || !text) && <span className={s.mic}>
        {heard.settled && <svg className={s.ring} viewBox="0 0 50 50" aria-hidden><rect x="1" y="1" width="48" height="48" rx="15.5" pathLength="1" style={{ animationDuration: `${BEAT}ms` }} /></svg>}
        <Mic ref={mic} about={namesHere()} linger={BEAT} onRefused={refused} onPart={(text, settled) => setHeard({ text, settled })} onState={(to) => { if (!listening) mend.current = false; setListening(to !== 'idle'); if (to === 'idle') setHeard({ text: '', settled: false }); }}
          onText={(t) => { if (mend.current) { type(t); box.current?.focus(); } else send(t, true); }} />
      </span>}
      <input ref={picker} type="file" multiple hidden tabIndex={-1} onChange={(e) => { take([...(e.target.files ?? [])]); e.target.value = ''; box.current?.focus(); }} />
    </div>
  </div>;
}

/** Topics they have: words that are likely to be said. */
const namesHere = () => (client.getQueryData<{ topics: TopicCard[] }>(['library', { brief: true }])?.topics ?? []).slice(0, 24).map((t) => t.title).join(', ').slice(0, 480);

function Chip({ a, onRemove, onAgain }: { a: Attached; onRemove(): void; onAgain(): void }) {
  // What the server refused it will refuse again. Anything else is worth another try.
  const waits = a.problem?.code === 'offline', bad = !!a.problem && !waits, again = bad && (a.problem!.status === 0 || a.problem!.status >= 500);
  return <li className={s.chip} data-bad={bad || undefined} data-still={waits || undefined} data-done={!!a.id || undefined}>
    <span className={s.gone} style={{ transform: `scaleX(${a.id ? 1 : 0.04 + a.share * 0.9})` }} />
    {a.preview ? <img src={a.preview} alt={a.name} /> : <FileGlyph />}
    {again ? <button type="button" className={s.again} onClick={onAgain}>Try again</button> : !a.preview && <span className={s.name}>{a.name.replace(/\.txt$/, '')}</span>}
    <IconButton icon="close" label={`Remove ${a.name}`} onClick={onRemove} />
    <span className="sr" role="status">{a.id || a.problem ? '' : `Sending ${a.name}`}</span>
  </li>;
}

function Waiting({ k }: { k: Kept }) {
  return <li className={s.kept}><span>{k.say || k.files.map((f) => f.name).join(', ')}</span><IconButton icon="close" label="Forget this" onClick={() => void forget(k.at)} /></li>;
}
