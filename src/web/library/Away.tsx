import { useEffect, useState } from 'react';
import type { TopicCard } from '../../shared/types';
import { useDo, useGet } from '../lib/data';
import { Button } from '../ui/Button';
import { Row } from './Topics';
import s from './library.module.css';

/** What was put away, as one line at the end that opens. */
export function Away({ topics, side, most, line }: { topics: TopicCard[]; side: number; most: number; line: number }) {
  const [open, setOpen] = useState(false), [idle, setIdle] = useState(false), back = useDo('restore');
  // Asked for once everything else is there: most days nobody looks.
  useEffect(() => { const id = setTimeout(setIdle, 1200, true); return () => clearTimeout(id); }, []);
  const { data } = useGet('library', { archived: true, brief: true }, { enabled: idle, stale: 120_000 });
  const here = new Set(topics.map((t) => t.id)), away = (data?.topics ?? []).filter((t) => !here.has(t.id)); if (!away.length) return null;
  return <>
    <button type="button" className={s.away} aria-expanded={open} onClick={() => setOpen(!open)}>{away.length} put away</button>
    {open && away.map((t) => <Row key={t.id} t={{ ...t, state: 'paused' }} side={side} most={most} line={line} soon act={<Button size="small" busy={back.isPending && back.variables?.ids[0] === t.id} onClick={() => back.mutate({ ids: [t.id] })}>Bring back</Button>} />)}
  </>;
}
