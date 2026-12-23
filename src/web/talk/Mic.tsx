import { useEffect, useImperativeHandle, useRef, useState, type Ref, type RefObject } from 'react';
import { Problem } from '../lib/api';
import { tellProblem } from '../lib/data';
import { Icon } from '../ui/Icon';
import { openEar, type Ear } from './ear';
import { listen, type Turn } from './listen';
import s from './mic.module.css';
import { hush } from './speaker';

export interface MicProps { /** What was heard, once they stop. */ onText(text: string): void; /** Words and names likely to come up. */ about?: string; disabled?: boolean; onState?(state: 'idle' | 'listening' | 'reading'): void; /** Kept at how loud the voice is, 0 to 1, many times a second. Give it to a Picture and the dust moves with the voice. */ level?: RefObject<number>; /** What has been understood so far, while they are still speaking. `settled`: they seem to be done, and it goes in `linger`. */ onPart?(text: string, settled: boolean): void; /** Once the words are known, keep listening this long, in ms, in case they go on. */ linger?: number; /** The plan does not pay for listening any more. Without this, they are told to type. */ onRefused?(why: Problem): void; ref?: Ref<MicHandle> }
export interface MicHandle { /** They are done: do not wait for quiet. */ done(): void; /** Forget what was said. */ drop(): void }
type State = 'idle' | 'opening' | 'listening' | 'reading';

/** Only one microphone listens at a time. */
let using: (() => void) | null = null;
const TALL = [0.45, 0.8, 1, 0.72, 0.5];

/** Tap to talk, tap or fall silent to stop. Escape forgets it. */
export function Mic({ onText, about, disabled, onState, level, onPart, linger, onRefused, ref }: MicProps) {
  const [state, setState] = useState<State>('idle'), [remark, setRemark] = useState('');
  const own = useRef(0), loud = level ?? own, halo = useRef<HTMLSpanElement>(null), bars = useRef<HTMLSpanElement>(null), now = useRef<{ turn?: Turn; ear?: Ear; drop(): void }>(null);
  const latest = useRef({ onText, onState, onPart, onRefused, about }); latest.current = { onText, onState, onPart, onRefused, about };
  const go = (to: State) => { setState(to); latest.current.onState?.(to === 'opening' ? 'listening' : to); };

  async function start() {
    using?.(); hush(); setRemark(''); go('opening');
    const it: NonNullable<typeof now.current> = { drop() { live = false; it.turn?.drop(); it.ear?.close(); if (now.current === it) { now.current = null; using = null; go('idle'); } } };
    let live = true; now.current = it; using = it.drop;
    try {
      it.ear = await openEar({ lost: () => it.turn?.done() }); if (!live) return it.ear.close();
      it.turn = listen(it.ear, { about: latest.current.about, level: loud, onState: (to) => { if (live) go(to); }, onPart: (text, settled) => { if (live) latest.current.onPart?.(text, settled); }, linger }); go('listening');
      const words = await it.turn.words; it.drop();
      if (words) latest.current.onText(words); else if (words === '') setRemark('I didn’t hear anything');
    } catch (e) {
      if (!live) return; it.drop(); const code = e instanceof Problem && e.code;
      if (code === 'plan' && latest.current.onRefused) latest.current.onRefused(e as Problem);
      else tellProblem(code === 'offline' ? new Problem(code, 'You are offline, so speech cannot be read.', 'Type it instead.') : code === 'plan' ? new Problem(code, (e as Problem).message, 'Type it instead.') : e);
    }
  }
  const done = () => { const it = now.current; if (it?.turn) { it.turn.done(); it.ear?.close(); } else it?.drop(); }, drop = () => now.current?.drop();
  const tap = () => { if (now.current) done(); else void start(); };
  useImperativeHandle(ref, () => ({ done, drop }));

  useEffect(() => () => now.current?.drop(), []);
  useEffect(() => { if (!remark) return; const id = setTimeout(() => setRemark(''), 2600); return () => clearTimeout(id); }, [remark]);
  useEffect(() => {
    if (state === 'idle') return;
    // Before anything else on the page hears it: this Escape is for the microphone.
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); now.current?.drop(); } };
    const away = () => { if (document.hidden) now.current?.turn?.done(); };
    addEventListener('keydown', key, true); document.addEventListener('visibilitychange', away);
    return () => { removeEventListener('keydown', key, true); document.removeEventListener('visibilitychange', away); };
  }, [state === 'idle']);
  useEffect(() => {
    const all = bars.current?.children; if (state !== 'listening' || !all) return;
    let frame = 0, v = 0, was = performance.now();
    const draw = (t: number) => {
      const heard = loud.current; v += (heard - v) * Math.min(1, (t - was) / (heard > v ? 40 : 160)); was = t;
      if (halo.current) halo.current.style.transform = `scale(${1 + v * 0.55})`;
      TALL.forEach((tall, i) => { (all[i] as HTMLElement).style.transform = `scaleY(${0.18 + v * tall * (0.68 + 0.14 * Math.sin(t / 90 + i * 1.9))})`; });
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(frame); for (const it of all) (it as HTMLElement).style.transform = ''; if (halo.current) halo.current.style.transform = ''; };
  }, [state, loud]);

  const label = state === 'idle' ? 'Speak' : 'Stop';
  return <span className={s.mic} data-state={state}>
    <span ref={halo} className={s.halo} />
    <button type="button" className={s.button} aria-label={label} title={label} disabled={disabled && state === 'idle'} onClick={(e) => { e.stopPropagation(); tap(); }}>
      {state === 'idle' ? <Icon name="mic" /> : <span ref={bars} className={s.bars} aria-hidden>{TALL.map((_, i) => <i key={i} />)}</span>}
    </button>
    <span role="status" className={remark ? s.remark : 'sr'}>{remark || (state === 'listening' ? 'Listening' : state === 'reading' ? 'Reading what you said' : '')}</span>
  </span>;
}
