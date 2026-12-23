import { Link } from 'wouter';
import { nameOf, type Brought } from '../../shared/bring';
import { Button } from '../ui/Button';
import s from './bring.module.css';
import { halt, type Way } from './way';
import { some } from './words';

/** On its way: first from this device, then into the library. Once Scry has it, nobody needs to stay. */
export function Going({ way, r, called, more }: { way: Way['going']; r: Brought | undefined; called: string | undefined; more: number }) {
  const sending = !!way, name = way?.name ?? (r ? (['hard', 'covered', 'readwise'].includes(r.kind) ? r.name.charAt(0).toUpperCase() + r.name.slice(1) : nameOf(r.name)) : called ?? ''), after = way?.after ?? more, says = way ? (way.lost ? 'Waiting for your connection' : `Sending it, ${Math.round(way.share * 100)}%`) : r?.doing || 'Opening it', share = way ? way.share : r?.share ?? 0;
  return <>
    <h1 tabIndex={-1}>{name || '\u00a0'}</h1>
    <p className={s.doing} role="progressbar" aria-label="How far it is" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)} aria-valuetext={says}>{says}</p>
    <p>{sending ? 'Keep this open until it is sent.' : 'You can leave. It goes on without you.'}{after > 0 && ` ${some(after, 'more comes', 'more come')} after it.`}</p>
    <div className={s.quiet}>{sending ? <Button look="bare" onClick={halt}>Stop</Button> : <Link href="/library" className={s.link}>Go to your library</Link>}</div>
  </>;
}
