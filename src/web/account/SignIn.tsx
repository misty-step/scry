import { useEffect, useState, type FormEvent } from 'react';
import { price } from '../../shared/account';
import { opened } from '../lib/tell';
import { Problem } from '../lib/api';
import { client } from '../lib/data';
import { at } from '../lib/mount';
import { Button } from '../ui/Button';
import { askCode } from './auth';
import { Code } from './Code';
import { addPasskey, canFill, canMake, canPasskey, passkeys, usedHere, usePasskey, waved } from './passkeys';
import { tellAgain } from './push';
import { Logo } from './Logo';
import { Scene } from './Scene';
import s from './signin.module.css';
import { firstPlace, linkFailed, starting } from './start';

/** A phone may close the app while someone looks for the email. Remember that a code is on its way. */
const PENDING = 'scry.code', OFFERED = 'scry.offered';
const pending = () => { try { const p = JSON.parse(localStorage.getItem(PENDING) ?? 'null') as { email: string; at: number } | null; return p && Date.now() - p.at < 600_000 ? p.email : ''; } catch { return ''; } };
/** How sure we are that this is an address, 0 to 1. The picture comes together as it does. */
const whole = (email: string) => (!email ? 0 : /^\S+@\S+\.\S{2,}$/.test(email) ? 0.94 : email.includes('@') ? 0.72 : Math.min(0.6, 0.34 + email.length * 0.035));

/** An address, then the six digits sent to it, or one tap with a passkey. Nobody leaves the app. */
export function SignIn() {
  const [step, setStep] = useState<'start' | 'code' | 'offer'>(pending() ? 'code' : 'start'), [email, setEmail] = useState(pending), [given, setGiven] = useState<string | null>(null);
  const [byKey, setByKey] = useState(usedHere() && canPasskey), [fills, setFills] = useState(true), [busy, setBusy] = useState(false), [done, setDone] = useState(false), [say, setSay] = useState(linkFailed ? 'That link has run out. Type your address and we’ll send a code.' : '');
  const tell = (e: unknown) => setSay(e instanceof Problem ? e.message : 'That did not go through. Try again in a minute.');

  const open = async () => {
    localStorage.removeItem(PENDING); tellAgain(); opened(true); setDone(true);
    // Coming back to a page of their own, they stay on it.
    if (starting || location.pathname === at('signin') || location.pathname === at('')) history.replaceState(null, '', firstPlace());
    await Promise.all([client.refetchQueries({ queryKey: ['me'] }), new Promise((r) => setTimeout(r, 500))]);
    if (!client.getQueryData(['me', {}])) location.reload();
  };
  /** Once, on a device that can: the next time takes one tap. */
  const codeWorked = async () => {
    localStorage.removeItem(PENDING); setBusy(false); setDone(true);
    if (!localStorage.getItem(OFFERED) && (await canMake()) && !(await passkeys().catch(() => [null])).length) { localStorage.setItem(OFFERED, 'yes'); setStep('offer'); } else await open();
  };
  const send = async (e: FormEvent) => {
    e.preventDefault(); if (busy) return; setBusy(true); setSay('');
    try { setGiven(await askCode(email.trim())); localStorage.setItem(PENDING, JSON.stringify({ email: email.trim(), at: Date.now() })); setStep('code'); } catch (x) { tell(x); } finally { setBusy(false); }
  };
  const withKey = async () => { setSay(''); setBusy(true); try { await usePasskey(); await open(); } catch (e) { if (!waved(e)) tell(e); setBusy(false); } };
  const makeKey = async () => { setSay(''); setBusy(true); try { await addPasskey(); await open(); } catch (e) { if (!waved(e)) tell(e); setBusy(false); } };

  // The email field offers passkeys by itself. What the server asks is good for five minutes, so ask again in four.
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (step !== 'start' || byKey) return;
    const stop = new AbortController(), t = setTimeout(() => setRound(round + 1), 240_000);
    void canFill().then(async (can) => { setFills(can); if (!can || stop.signal.aborted) return; await usePasskey({ quiet: true, signal: stop.signal }); await open(); }).catch((e) => { if (!waved(e) && !stop.signal.aborted && (e as Problem).code !== 'offline' && (e as Problem).code !== 'slow_down') tell(e); });
    return () => { stop.abort(); clearTimeout(t); };
  }, [step, byKey, round]);

  useEffect(() => { const was = document.title; document.title = starting ? 'Start free · Scry' : 'Sign in · Scry'; return () => { document.title = was; }; }, []);

  const showing = step === 'code' && given;
  return <main className={s.page}>
    <a className={s.mark} aria-label="Scry, home" href={at('')}><Logo /></a>
    <Scene hold={done || showing ? 1 : step === 'code' ? 0.5 : email ? whole(email) : null} busy={busy} code={done ? null : showing || null} />
    <div className={s.words}>
      {step === 'start' && (byKey ? <>
        <h1>Sign in to Scry</h1>
        <Button look="main" wide busy={busy} onClick={() => void withKey()}>Sign in</Button>
        <Button look="bare" onClick={() => { setSay(''); setByKey(false); }}>Use email instead</Button>
        <p role="alert" className={s.say}>{say}</p>
      </> : <form onSubmit={send}>
        <h1>{starting ? <>Seven days free, no&nbsp;card</> : 'Sign in to Scry'}</h1>
        {starting && <p className={s.why}>{price} a month only if you subscribe.</p>}
        <input type="email" name="email" autoComplete="username webauthn" autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="go" required aria-label="Email" placeholder="Email" className={s.email} value={email} onChange={(e) => { setEmail(e.target.value); setSay(''); }} />
        <Button type="submit" look="main" wide busy={busy}>Email me a code</Button>
        {!fills && canPasskey && <Button look="bare" onClick={() => void withKey()}>Use a passkey</Button>}
        <p role="alert" className={s.say}>{say}</p>
      </form>)}
      {step === 'code' && <>
        <h1>{given ? 'Here is your code' : 'Check your email'}</h1>
        <p className={s.to}><span>{email.trim()}</span><button type="button" disabled={busy} onClick={() => { localStorage.removeItem(PENDING); setGiven(null); setSay(''); setStep('start'); }}>Change</button></p>
        <Code email={email.trim()} given={given} onGiven={setGiven} onBusy={setBusy} onDone={() => void codeWorked()} />
      </>}
      {step === 'offer' && <>
        <h1>Skip the code next&nbsp;time</h1>
        <p className={s.why}>A passkey signs you in with your face, fingerprint or screen lock.</p>
        <Button look="main" wide busy={busy} onClick={() => void makeKey()}>Add a passkey</Button>
        <Button look="bare" disabled={busy} onClick={() => void open()}>Not now</Button>
        <p role="alert" className={s.say}>{say}</p>
      </>}
    </div>
    <footer className={s.foot}><a href={at('privacy')}>Privacy</a><a href={at('terms')}>Terms</a></footer>
  </main>;
}
