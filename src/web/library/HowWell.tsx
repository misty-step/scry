import { Radio } from '@base-ui/react/radio';
import { RadioGroup } from '@base-ui/react/radio-group';
import { useEffect, useState } from 'react';
import { DAY } from '../../shared/memory';
import type { Forecast, TopicCard } from '../../shared/types';
import { call, now } from '../lib/api';
import { useDo, useGet } from '../lib/data';
import { Button, IconButton } from '../ui/Button';
import { Input } from '../ui/Field';
import { Icon } from '../ui/Icon';
import { Sheet } from '../ui/Sheet';
import { aDay, often } from './time';
import s from './topic.module.css';

const LEVELS = [{ keep: 0.8, name: 'Lightly', is: 'Kept lightly' }, { keep: 0.9, name: 'Normally', is: 'Kept normally' }, { keep: 0.95, name: 'Must not forget', is: 'Must not forget' }] as const;
const levelOf = (keep: number) => LEVELS.find((l) => Math.abs(l.keep - keep) < 0.006);
const dayName = (at: number) => new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'long', ...(new Date(at).getFullYear() === new Date(now()).getFullYear() ? {} : { year: 'numeric' }) });

/** What is asked of this topic, as one line that opens the choice: how well, and by when. */
export function HowWell({ t }: { t: TopicCard }) {
  const [open, setOpen] = useState(false), { data } = useGet('forecast', { topic: t.id }, { stale: 300_000 }), level = levelOf(t.keep);
  const says = [level?.is ?? `Kept at ${Math.round(t.keep * 100)}%`, t.by > 0 && `by ${dayName(t.by)}`, data && aDay(data.minutes, 'about ')].filter(Boolean).join(', ');
  return <><button type="button" className={s.level} aria-haspopup="dialog" onClick={() => setOpen(true)}>{says}<Icon name="down" size={18} /></button>
    <Sheet open={open} onClose={() => setOpen(false)} title="How well do you want to know it?"><Choice t={t} close={() => setOpen(false)} /></Sheet></>;
}

/** Three choices, each with what it costs, and a date if there is one to be ready for. */
function Choice({ t, close }: { t: TopicCard; close(): void }) {
  const { data } = useGet('forecast', { topic: t.id }, { stale: 300_000 }), set = useDo('set_topic', { quiet: true }), [keep, setKeep] = useState(levelOf(t.keep)?.keep ?? 0);
  const choose = (k: number) => { const was = keep; setKeep(k as typeof keep); set.mutate({ id: t.id, keep: k as 0.8 }, { onError: () => setKeep(was) }); }, cost = (k: number) => data?.options.find((o) => Math.abs(o.keep - k) < 0.006)?.minutes;
  return <><RadioGroup className={s.levels} aria-label="How well" value={keep} onValueChange={(v) => choose(v as number)}>
    {LEVELS.map((l) => <Radio.Root key={l.keep} value={l.keep} className={s.choice}><i aria-hidden />{l.name}<span>{cost(l.keep) !== undefined && aDay(cost(l.keep)!)}</span></Radio.Root>)}
  </RadioGroup><ByWhen t={t} keep={keep || t.keep} close={close} /></>;
}

const asDate = (at: number) => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
/** The end of that day, where they are. */
const endOf = (date: string) => { const [y, m, d] = date.split('-').map(Number); return y && m && d && y > 2000 ? new Date(y, m - 1, d, 23, 59).getTime() : 0; };

function ByWhen({ t, keep, close }: { t: TopicCard; keep: number; close(): void }) {
  const [date, setDate] = useState(t.by ? asDate(t.by) : ''), by = date ? endOf(date) : 0, soon = by > now(), { data, isFetching } = useGet('forecast', { topic: t.id, keep, by }, { enabled: soon, stale: 300_000 }), set = useDo('set_topic', { done: close }), new_ = by !== (t.by ? endOf(asDate(t.by)) : 0), cost = soon && !isFetching ? data : undefined, better = useBetter(t.id, keep, by, cost);
  const says = date && !soon ? <p>That day has passed. Choose a later one.</p> : cost?.by ? <Cost f={cost} f_by={cost.by} better={better} /> : null;
  return <div className={s.when}>
    <Input label="By a date" showLabel type="date" min={asDate(now() + DAY)} value={date} onChange={(e) => setDate(e.target.value)} end={date ? <IconButton icon="close" label="No date" onClick={() => { setDate(''); if (t.by) set.mutate({ id: t.id, by: 0 }); }} /> : undefined} />
    <div className={s.cost} data-on={!!says || undefined} aria-live="polite"><div>{says}
      {soon && new_ && cost && <div className={s.choose}>
        {better > 0 && <Button look="main" busy={set.isPending} onClick={() => set.mutate({ id: t.id, by: better })}>Make it {dayName(better)}</Button>}
        <Button look={better > 0 ? 'soft' : 'main'} busy={set.isPending} onClick={() => set.mutate({ id: t.id, by })}>{better > 0 ? `Keep ${dayName(by)}` : `Know it by ${dayName(by)}`}</Button>
      </div>}
    </div></div>
  </div>;
}
function Cost({ f, f_by: { days, newPerDay, fits }, better }: { f: Forecast; f_by: NonNullable<Forecast['by']>; better: number }) {
  const what = `${newPerDay > 0 ? `${often(newPerDay)}, ` : ''}${aDay(f.minutes, 'about ')}`;
  return <p>{fits ? `${days} ${days === 1 ? 'day' : 'days'}: ${what}.` : `That is too soon. It would take ${what}.${better ? ` ${dayName(better)} would work.` : ''}`}</p>;
}

/** The first later date that can be met, looked for only when the one they chose cannot. */
function useBetter(topic: string, keep: number, by: number, f?: Forecast): number {
  const [found, setFound] = useState(0), late = !!f?.by && !f.by.fits;
  useEffect(() => {
    setFound(0); if (!late) return; let live = true; const days = Math.max(1, f!.by!.days);
    void Promise.all([1.3, 1.7, 2.3, 3.2, 4.5, 7, 12].map((k) => { const at = by + Math.ceil(days * (k - 1)) * DAY; return call('forecast', { topic, keep, by: at }).then((r) => (r.by?.fits ? at : 0), () => 0); })).then((all) => { if (live) setFound(all.find(Boolean) ?? 0); });
    return () => { live = false; };
  }, [topic, keep, by, late]);
  return found;
}
