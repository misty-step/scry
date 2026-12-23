import { useState } from 'react';
import { NOTES, type MyMe, type Note } from '../../shared/account';
import { call, now } from '../lib/api';
import { tellProblem, useGet } from '../lib/data';
import { at } from '../lib/mount';
import { Button } from '../ui/Button';
import { Sheet } from '../ui/Sheet';
import { Screen } from './parts';
import s from './settings.module.css';
import { since } from './words';

/** What people sent, for whoever runs this Scry. Everyone else sees that there is nothing for them. */
export function Notes({ me }: { me: MyMe }) {
  const { data } = useGet('read_feedback', {}), [more, setMore] = useState<Note[]>([]), first = data?.notes, all = [...(first ?? []), ...more], [over, setOver] = useState(false), [seen, setSeen] = useState<Note | null>(null), [open, setOpen] = useState(false);
  const older = async () => { try { const { notes } = await call('read_feedback', { before: all.at(-1)!.id }); setMore([...more, ...(notes ?? [])]); if ((notes?.length ?? 0) < NOTES) setOver(true); } catch (e) { tellProblem(e); } };
  if (!data) return null;
  return <Screen title="Feedback" back="/settings">
    {!first ? <p className={s.after}>Only the person who runs this Scry can read what people send.</p> : !all.length ? <p className={s.after}>Nobody has sent anything yet.</p> : <ul className={s.notes}>
      {all.map((n) => <li key={n.id}>{n.picture && <button type="button" aria-label="Their screen" onClick={() => { setSeen(n); setOpen(true); }}><img src={at(`media/feedback/${n.id}`)} alt="" loading="lazy" /></button>}<div><p>{n.say}</p><small>{n.email}, {since(n.sentAt, now(), me.tz)}{n.at && `, on ${n.at}`}</small></div></li>)}
    </ul>}
    {!over && all.length >= NOTES && <Button size="small" onClick={() => void older()}>Older</Button>}
    <Sheet open={open} onClose={() => setOpen(false)} title="Their screen">{seen && <div className={s.sheet}>{seen.say && <p className={s.after}>{seen.say}</p>}<img className={s.whole} src={at(`media/feedback/${seen.id}`)} alt="" /></div>}</Sheet>
  </Screen>;
}
