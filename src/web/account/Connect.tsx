import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'wouter';
import { clientName } from '../../shared/account';
import { Picture } from '../grains/Picture';
import { Problem } from '../lib/api';
import { client } from '../lib/data';
import { Button } from '../ui/Button';
import { Input } from '../ui/Field';
import { auth } from './auth';
import s from './connect.module.css';

interface Asking { name: string; writes: boolean }
/** Shown in two halves, the way a terminal prints it. */
const halves = (code: string) => (code.length === 8 ? `${code.slice(0, 4)} ${code.slice(4)}` : code);

/** Approve a terminal or agent that asks to sign in. */
export function Connect() {
  const [code, setCode] = useState(() => tidy(new URLSearchParams(location.search).get('user_code') ?? '')), [typed, setTyped] = useState(''), [asking, setAsking] = useState<Asking | null>(null), [over, setOver] = useState<'approved' | 'denied' | null>(null), [say, setSay] = useState(''), [busy, setBusy] = useState<'yes' | 'no' | null>(null);
  useEffect(() => {
    if (!code) return; let live = true; setSay('');
    // Looking is what ties the code to the person who is signed in here.
    void auth<{ status: string; client_id?: string; scope?: string }>('device?user_code=' + encodeURIComponent(code)).then((r) => {
      if (!live) return;
      if (r.status !== 'pending') setOver(r.status === 'approved' ? 'approved' : 'denied');
      else if (r.client_id === undefined) refuse(new Problem('access_denied', 'Someone else opened this code first.'));
      else setAsking({ name: clientName(r.client_id), writes: r.scope !== 'read' });
    }).catch((e) => { if (live) refuse(e); });
    return () => { live = false; };
  }, [code]);
  const refuse = (e: unknown) => { setSay(e instanceof Problem ? e.message : 'That did not go through. Try again in a minute.'); setCode(''); setAsking(null); };
  const answer = async (yes: boolean) => {
    setBusy(yes ? 'yes' : 'no');
    try { await auth(`device/${yes ? 'approve' : 'deny'}`, { userCode: code }); setOver(yes ? 'approved' : 'denied'); void client.invalidateQueries({ queryKey: ['me'] }); } catch (e) { refuse(e); } finally { setBusy(null); }
  };
  const enter = (e: FormEvent) => { e.preventDefault(); if (tidy(typed)) setCode(tidy(typed)); };

  // Whoever asks is a letter still in pieces. A yes makes it whole, a no lets it go.
  const slot = useRef<HTMLDivElement>(null), name = asking?.name ?? '';
  return <main className={s.page}><div className={s.scene} ref={slot} aria-hidden><Picture of={{ id: 'connect', picture: null, glyph: (name[0] ?? 'S').toUpperCase() }} hold={over === 'approved' ? 1 : over || !asking ? 0 : 0.55} slot={slot} /></div><div className={s.words}>
    {over ? <>
      <h1>{over === 'approved' ? `${asking?.name ?? 'It'} is connected` : 'Nothing was connected'}</h1>
      <p>{over === 'approved' ? 'Go back to where you started. You can disconnect it in Settings at any time.' : 'Whatever asked cannot see your library.'}</p>
      <Link href="/" className={s.home}>Open Scry</Link>
    </> : asking ? <>
      <h1>Connect {asking.name}?</h1>
      <p>{asking.writes ? 'It can quiz you, add and change topics, and see what you know. Every change can be undone.' : 'It can see your topics and what you know. It cannot change anything.'}</p>
      <p>Say yes only if you just asked for this, and it shows the same code.</p>
      <p className={s.code} aria-label={[...code].join(' ')}>{halves(code)}</p>
      <Button look="main" wide busy={busy === 'yes'} disabled={!!busy} onClick={() => void answer(true)}>Connect</Button>
      <Button look="bare" busy={busy === 'no'} disabled={!!busy} onClick={() => void answer(false)}>No</Button>
    </> : !code && <form onSubmit={enter}>
      <h1>Connect a terminal or agent</h1>
      <Input label="The code it shows" showLabel autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} autoCapitalize="characters" autoCorrect="off" autoComplete="off" spellCheck={false} maxLength={12} placeholder="ABCD 2345" />
      <Button type="submit" look="main" wide disabled={!tidy(typed)}>Continue</Button>
      <p role="alert" className={s.say}>{say}</p>
    </form>}
  </div></main>;
}
const tidy = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
