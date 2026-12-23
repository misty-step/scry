import { useEffect } from 'react';
import { call, wrote } from './api';
import { client } from './data';

interface Making { making?: unknown; topics?: { making?: unknown }[]; state?: string }
/** Is something being made, as far as this page knows? Words sent a moment ago may not have become a topic yet. */
const busy = () => Date.now() - wrote.at < 60_000 || client.getQueryCache().findAll().some((q) => { const d = q.state.data as Making | undefined; return ['library', 'topic', 'receipt'].includes(String(q.queryKey[0])) && !!(d?.making || d?.topics?.some?.((t) => t.making) || d?.state === 'running'); });

/** Someone who leaves while something is being made is told by one notification when it is ready. Coming back calls that off. */
export function useLeaving(on: boolean) {
  useEffect(() => {
    if (!on) return; let left = false;
    const seen = () => {
      if (document.hidden && !left && busy()) { left = true; void call('away', {}, { keepalive: true }).catch(() => {}); }
      else if (!document.hidden && left) { left = false; void call('away', { back: true }).catch(() => {}); }
    };
    document.addEventListener('visibilitychange', seen); return () => document.removeEventListener('visibilitychange', seen);
  }, [on]);
}
