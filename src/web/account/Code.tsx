import { useEffect, useRef, useState } from 'react';
import type { Problem } from '../lib/api';
import { Button } from '../ui/Button';
import { askCode, auth } from './auth';
import s from './signin.module.css';

const WAIT = 30, DEAD = ['OTP_EXPIRED', 'TOO_MANY_ATTEMPTS'];
/** Six digits, sent to an address. Typed, pasted or filled in by the phone; the sixth one sends them. `given` types itself: on someone's own machine there is no email. */
export function Code({ email, given, onBusy, onGiven, onDone }: { email: string; given: string | null; onBusy?(on: boolean): void; onGiven(code: string | null): void; onDone(): void }) {
  const [code, setCode] = useState(''), [busy, setBusy] = useState(false), [say, setSay] = useState(''), [wait, setWait] = useState(WAIT), [dead, setDead] = useState(false), cells = useRef<HTMLLabelElement>(null), input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (wait <= 0) return; const t = setTimeout(() => setWait(wait - 1), 1000); return () => clearTimeout(t); }, [wait]);

  const tell = (e: unknown) => { const r = e as Problem; setSay(r.message); return r.code; };
  const enter = async (otp: string) => {
    setBusy(true); onBusy?.(true); setSay('');
    try { await auth('sign-in/email-otp', { email, otp }); onDone(); }
    catch (e) {
      const why = tell(e); onBusy?.(false); setBusy(false);
      if (DEAD.includes(why)) { setDead(true); setWait(0); } if (why === 'offline' || why === 'slow_down') return;
      setCode(''); input.current?.focus({ preventScroll: true });
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) cells.current?.animate([0, -7, 6, -4, 2, 0].map((x) => ({ transform: `translateX(${x}px)` })), { duration: 240, easing: 'ease-out' });
    }
  };
  const type = (v: string) => { const d = v.replace(/\D/g, '').slice(0, 6); if (busy || d === code) return; setCode(d); setSay(''); if (d.length === 6) void enter(d); };
  const again = async () => { setSay(''); setCode(''); setDead(false); setWait(WAIT); try { onGiven(await askCode(email)); setSay('A new code is on its way.'); } catch (e) { tell(e); setWait(0); } input.current?.focus({ preventScroll: true }); };

  // Let it be read before it goes in. Anything typed by hand takes over.
  useEffect(() => {
    if (!given) return; setSay('');
    const slow = !matchMedia('(prefers-reduced-motion: reduce)').matches, timers = [...given].map((_, i) => setTimeout(() => { if (i < 5) setCode(given.slice(0, i + 1)); else type(given); }, 1300 + (slow ? i * 90 : 0)));
    const stop = () => timers.forEach(clearTimeout), el = input.current!; el.addEventListener('beforeinput', stop);
    return () => { stop(); el.removeEventListener('beforeinput', stop); };
  }, [given]);

  return <div className={s.codes}>
    <label ref={cells} className={s.cells} data-busy={busy || undefined}>
      <span className="sr">Six-digit code</span>
      <input ref={input} autoFocus inputMode="numeric" pattern="\d*" autoComplete="one-time-code" enterKeyHint="done" value={code} readOnly={busy || dead} onChange={(e) => type(e.target.value)} />
      {Array.from({ length: 6 }, (_, i) => <span key={i} aria-hidden data-here={(i === code.length && !dead) || undefined}>{code[i]}</span>)}
    </label>
    <p role="status" className={s.say}>{say}</p>
    <Button look={dead ? 'main' : 'bare'} wide={dead} disabled={wait > 0 || busy} onClick={() => void again()}>{wait > 0 ? `Send another in ${wait}` : 'Send another'}</Button>
  </div>;
}
