import { useEffect, useState } from 'react';
import type { MyMe } from '../../shared/account';
import { call } from '../lib/api';
import { tellProblem } from '../lib/data';
import { at } from '../lib/mount';
import { useWaiting } from '../talk/outbox';
import { Button } from '../ui/Button';
import { Input } from '../ui/Field';
import { Sheet } from '../ui/Sheet';
import { forgetHere, signOut, unsent } from './auth';
import s from './settings.module.css';
import { notSent } from './words';

/** Leaving this device, every device, or for good. */
export function Leave({ me }: { me: MyMe }) {
  const [asking, setAsking] = useState<'here' | 'everywhere' | 'forever' | null>(null), said = useWaiting().length, [lost, setLost] = useState(''), [typed, setTyped] = useState(''), [busy, setBusy] = useState(false), sure = typed.trim().toLowerCase() === me.email.toLowerCase();
  const out = async (everywhere: boolean) => { setBusy(true); try { await signOut(everywhere); } catch (e) { tellProblem(e); setBusy(false); } };
  // What was answered or said offline exists only here. Everything else is safe on the server, so nothing else needs asking.
  const leave = (how: 'here' | 'everywhere') => { const answers = unsent(); if (answers + said) { setLost(notSent(answers, said)); setAsking(how); } else void out(how === 'everywhere'); };
  const forever = async () => { if (!sure || busy) return; setBusy(true); try { await call('delete_account', { email: typed }); await forgetHere(true); location.assign(at('')); } catch (e) { tellProblem(e); setBusy(false); } };
  useEffect(() => { if (!asking) setTyped(''); }, [asking]);
  return <>
    <div className={s.pair}><Button size="small" disabled={busy} onClick={() => leave('here')}>Sign out</Button><Button size="small" disabled={busy} onClick={() => leave('everywhere')}>Sign out everywhere</Button></div>
    <div className={s.last}><Button look="bare" size="small" onClick={() => setAsking('forever')}>Delete account</Button></div>
    <Sheet open={asking === 'here' || asking === 'everywhere'} onClose={() => setAsking(null)} title="Not sent yet">
      <div className={s.sheet}><p className={s.after}>{lost}</p><Button look="main" wide onClick={() => setAsking(null)}>Stay signed in</Button><Button look="bare" busy={busy} onClick={() => void out(asking === 'everywhere')}>Sign out anyway</Button></div>
    </Sheet>
    <Sheet open={asking === 'forever'} onClose={() => setAsking(null)} title="Delete your account">
      <form className={s.sheet} onSubmit={(e) => { e.preventDefault(); void forever(); }}>
        <p className={s.after}>Your library, every answer, your files and your plan go for good. This cannot be undone. <a href={at('api/v2/export.zip')} download>Export everything</a> first if you may want it.</p>
        <Input label={`Type ${me.email} to be sure`} showLabel type="email" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} />
        <Button type="submit" look="main" wide busy={busy} disabled={!sure}>Delete everything</Button>
      </form>
    </Sheet>
  </>;
}
