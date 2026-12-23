import { useEffect, useState } from 'react';
import type { MyMe } from '../../shared/account';
import { now, Problem } from '../lib/api';
import { tellProblem } from '../lib/data';
import { Button, IconButton } from '../ui/Button';
import { Input } from '../ui/Field';
import { Icon } from '../ui/Icon';
import { Menu } from '../ui/Menu';
import { Row } from '../ui/Page';
import { Sheet } from '../ui/Sheet';
import { toast } from '../ui/Toast';
import { askCode } from './auth';
import { Code } from './Code';
import { addPasskey, canMake, passkeys, removePasskey, renamePasskey, waved, type Passkey } from './passkeys';
import s from './settings.module.css';
import { since } from './words';

const tell = (e: unknown) => { if (!waved(e)) tellProblem(e); };

/** Ways in without a code: one for each device, or one that a password manager carries between them. */
export function Passkeys({ me }: { me: MyMe }) {
  const [list, setList] = useState<Passkey[] | null>(null), [open, setOpen] = useState(false), [can, setCan] = useState(false), [busy, setBusy] = useState(false), [code, setCode] = useState<{ given: string | null } | null>(null), [naming, setNaming] = useState<Passkey | null>(null), [name, setName] = useState('');
  const load = () => passkeys().then(setList).catch(() => setList(null));
  useEffect(() => { void load(); void canMake().then(setCan); }, []);
  const add = async () => {
    setBusy(true);
    try { await addPasskey(); setCode(null); await load(); toast({ say: 'Next time, sign in with one tap.' }); }
    // The server wants to be sure it is still you: a sign-in from less than a day ago.
    catch (e) { if (e instanceof Problem && e.code === 'SESSION_NOT_FRESH') try { setCode({ given: await askCode(me.email) }); } catch (x) { tell(x); } else tell(e); }
    finally { setBusy(false); }
  };
  const remove = async (k: Passkey) => { try { await removePasskey(k.id); await load(); toast({ say: `${k.name || 'The passkey'} no longer signs you in. Delete it from your device too.` }); } catch (e) { tell(e); } };
  const rename = async () => { if (!naming || !name.trim()) return; try { await renamePasskey(naming.id, name.trim()); setNaming(null); await load(); } catch (e) { tell(e); } };
  const close = () => { setOpen(false); setCode(null); setNaming(null); };
  return <>
    <button type="button" className={s.go} onClick={() => setOpen(true)}><span>Passkeys</span><i>{list ? list.length || 'None' : ''}</i><Icon name="forward" size={20} /></button>
    <Sheet open={open} onClose={close} title={code ? 'Is it you?' : naming ? 'Rename' : 'Passkeys'}>
      {code ? <div className={s.sheet}><p className={s.after}>{code.given ? `Your code is ${code.given}.` : `We sent a code to ${me.email}.`}</p><Code email={me.email} given={code.given} onGiven={(given) => setCode({ given })} onDone={() => { setCode(null); void add(); }} /></div>
      : naming ? <form className={s.sheet} onSubmit={(e) => { e.preventDefault(); void rename(); }}><Input label="Name" autoFocus value={name} maxLength={60} autoComplete="off" onChange={(e) => setName(e.target.value)} /><Button type="submit" look="main" wide disabled={!name.trim()}>Save</Button></form>
      : <div className={s.sheet}>
        {list?.length ? <div>{list.map((k) => <Row key={k.id} name={k.name || 'Passkey'} note={`Added ${since(Date.parse(k.createdAt), now(), me.tz)}`}><Menu items={[{ label: 'Rename', run: () => { setName(k.name ?? ''); setNaming(k); } }, { label: 'Remove', run: () => void remove(k) }]}><IconButton icon="more" label={`More about ${k.name || 'this passkey'}`} /></Menu></Row>)}</div> : <p className={s.after}>A passkey signs you in with your face, fingerprint or screen lock, instead of a code.</p>}
        {can ? <Button look="main" wide busy={busy} onClick={() => void add()}>Add a passkey</Button> : <p className={s.after}>This device has no face, fingerprint or screen lock to make one with.</p>}
      </div>}
    </Sheet>
  </>;
}
