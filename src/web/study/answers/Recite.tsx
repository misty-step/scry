import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { isTouch } from '../../lib/look';
import { Mic } from '../../talk/Mic';
import { Say, type SayHandle } from '../../ui/Say';
import { useDraft } from '../draft';
import s from '../study.module.css';
import c from './answers.module.css';
import { Done, Talk } from './Done';
import { against, asked, filled, flow, gaps, heard, joined, type Stretch, type Word } from './gaps';
import type { Kind } from './kind';

/** Boxes have no direction of their own, so a text written from the right says so. */
const way = (text: string) => (/^[^\p{L}]*[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}]/u.test(text) ? 'rtl' : undefined);

/** The text itself, with gaps, or the line before it. A few gaps are filled where they are. With most of it hidden, what they type runs into the line, word by word. */
export function Recite(k: Kind<'recite'>) {
  const { q, body, v, told } = k, open = v.step?.do === 'ask' ? v.step.gaps : undefined, lines = useMemo(() => gaps(body.line, body.hide, q.id + v.step?.key, open), [body, q.id, v.step?.key]);
  if (told) return <After {...k} lines={lines} />;
  return body.hide === 'some' ? <Gaps {...k} lines={lines} /> : <Whole {...k} lines={lines} />;
}

/** The line before, small: it is where to begin, not what is asked. */
const Before = ({ text, last }: { text: string; last?: boolean }) => (text ? <p className={c.cue} data-lines={(!last && text.includes('\n')) || undefined}>{(last ? text.split('\n').slice(-1) : text.split('\n')).map((l, i) => <span key={i} className={c.verseLine}>{l}</span>)}</p> : null);

function Whole({ q, body, it, v, lines, level, about }: Kind<'recite'> & { lines: Word[][] }) {
  const [text, setText, clear] = useDraft(q.id + body.hide), box = useRef<SayHandle>(null), most = body.hide === 'most', send = (t: string, how: 'typed' | 'spoken') => { clear(); it.answer({ text: most ? joined(lines, t, how === 'spoken') : t, how }); };
  useEffect(() => { if (!isTouch()) box.current?.focus(); }, []);
  const run = most ? flow(lines, text) : null, left = run?.words.filter((w) => !w).length ?? 0; let n = -1;
  return <>
    <div className={`${s.part} ${c.verse}`} dir={way(body.line)}>
      <Before text={body.before} />
      {run && <p data-lines={lines.length > 1 || undefined}><span aria-hidden>{lines.map((l, i) => <span key={i} className={c.verseLine}>{l.map((w, j) => {
        if (!w.hidden) return <span key={j}>{j > 0 && ' '}{w.text}</span>; const b = ++n, word = run.words[b]!;
        return <span key={j}>{j > 0 && ' '}<i className={c.blank} data-filled={!!word || undefined} data-now={b === run.now || undefined}>{word || '\u200b'}</i></span>;
      })}{i === lines.length - 1 && run.over.length > 0 && <span className={c.over}> {run.over.join(' ')}</span>}</span>)}</span>
        <span className="sr">{lines.map((l) => l.filter((w) => !w.hidden).map((w) => w.text).join(' ')).join(', ')} … The rest is hidden: {run.words.length} {run.words.length === 1 ? 'word' : 'words'}, {left} still open.</span></p>}
    </div>
    <div className={s.main}><Say ref={box} value={text} onChange={setText} disabled={v.phase === 'judging'} placeholder={body.line.includes('\n') ? 'The lines' : most ? 'The rest of the line' : 'The line'} label={`${q.prompt} ${body.before}`} lines={most ? 2 : 6} onSend={() => send(text, 'typed')} mic={<Mic onText={(t) => send(t, 'spoken')} about={about} level={level} />} /></div>
  </>;
}

const trim = (w: string) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
const HOW: Record<Stretch['is'], string | undefined> = { had: undefined, missed: c.missed, theirs: c.theirs };
/** The line as it is. Where they missed something, the words stand in the box that was left open, after what they said instead. */
function After({ q, body, told, lines }: Kind<'recite'> & { lines: Word[][] }) {
  const { judged, reply } = told!, right = judged.outcome === 'right', all = right ? { apart: false, lines: lines.map((l): Stretch[] => [{ text: l.map((w) => w.text).join(' '), is: 'had' }]) } : against(lines, judged.diff, body.hide), said = all.apart && reply.how !== 'gave_up' ? reply.text.trim() : '', wrote = said ? [] : (judged.diff ?? []).filter((d) => d.wrote).slice(0, 3);
  return <div className={`${s.part} ${c.verse}`} data-missed={(!right && !all.apart) || undefined} dir={way(body.line)}>
    <Before text={body.before} last={body.hide === 'some'} />
    <p key={q.id} data-lines={lines.length > 1 || undefined}>{all.lines.map((l, i) => <span key={i} className={c.verseLine}>{l.map((x, j) => <span key={j}>{j > 0 && ' '}
      {x.is === 'theirs' ? <s className={HOW[x.is]}><span className="sr">You said: </span>{x.text}</s> : x.is === 'missed' ? <mark className={HOW[x.is]}><span className="sr">Missed: </span>{x.text}</mark> : x.text}</span>)}</span>)}</p>
    {wrote.length > 0 && <p className={c.own} dir="auto">{wrote.map((d) => `You wrote “${trim(d.wrote!)}”. It is “${trim(d.text)}”.`).join(' ')}</p>}
    {said && <p className={c.own} dir="auto">You said “{said.replace(/[.\s]+$/, '')}”</p>}
  </div>;
}

function Gaps({ q, body, it, lines, level, about }: Kind<'recite'> & { lines: Word[][] }) {
  const count = lines.flat().filter((w) => w.hidden).length, [draft, setDraft, clear] = useDraft(q.id + body.hide), [words, put] = useState<string[]>(() => { const w = draft.split('\u0001'); return Array.from({ length: count }, (_, i) => w[i] ?? ''); }), boxes = useRef<(HTMLInputElement | null)[]>([]);
  const set = (i: number, t: string) => { const next = words.map((w, k) => (k === i ? t : w)); put(next); setDraft(next.some(Boolean) ? next.join('\u0001') : ''); };
  const some = words.some((w) => w.trim()), pick = asked(lines), send = () => { if (some) { clear(); it.answer({ how: 'typed', text: filled(lines, words), pick }); } };
  const go = (i: number) => { const next = boxes.current[i]; next?.focus({ preventScroll: true }); next?.select(); };
  // Several words at once, pasted or put there by the keyboard, belong to the gaps that follow.
  const type = (i: number, t: string) => { const many = t.trim().split(/\s+/); if (i + 1 < count && many.length < 2 && /\S\s$/.test(t)) { set(i, t.trim()); go(i + 1); return; } if (many.length < 2 || i + 1 >= count) { set(i, t); return; } const next = words.map((w, k) => (k < i || k - i >= many.length ? w : k === count - 1 ? many.slice(k - i).join(' ') : many[k - i]!)); put(next); setDraft(next.join('\u0001')); go(Math.min(count - 1, i + many.length - 1)); };
  const key = (e: KeyboardEvent<HTMLInputElement>, i: number) => {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); const open = words.findIndex((w, k) => k > i && !w.trim()); if (open >= 0) go(open); else send(); }
    else if (e.key === ' ' && words[i]!.trim() && !e.nativeEvent.isComposing) { e.preventDefault(); if (i + 1 < count) go(i + 1); } else if (e.key === 'Backspace' && !words[i] && i > 0) { e.preventDefault(); go(i - 1); }
  };
  useEffect(() => { if (!isTouch()) go(0); }, []);
  let n = -1;
  return <>
    <div className={`${s.part} ${c.verse}`} dir={way(body.line)}>
      <Before text={body.before} last />
      <p data-lines={lines.length > 1 || undefined}>{lines.map((l, i) => <span key={i} className={c.verseLine}>{l.map((w, j) => { if (!w.hidden) return <span key={j}>{j > 0 && ' '}{w.text}</span>; const k = ++n; return <span key={j}>{j > 0 && ' '}<input ref={(el) => { boxes.current[k] = el; }} className={c.gap} value={words[k]} aria-label={`Missing word ${k + 1} of ${count}. ${l.map((x) => (x.hidden ? 'blank' : x.text)).join(' ')}`} autoCapitalize="none" autoComplete="off" autoCorrect="off" spellCheck={false} enterKeyHint={k + 1 < count ? 'next' : 'done'} style={{ width: `${Math.max(4.2, words[k]!.length * 0.56 + 0.9)}em` }} onChange={(e) => type(k, e.target.value)} onKeyDown={(e) => key(e, k)} /></span>; })}</span>)}</p>
    </div>
    <Done ready={some} send={send}><Talk onText={(t) => { clear(); it.answer({ how: 'spoken', text: heard(lines, t), pick }); }} about={about} level={level} /></Done>
  </>;
}
