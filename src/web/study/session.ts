/** A sitting, wired to this device: the server, what is kept offline, the clock and the page. */
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { Result } from '../../shared/types';
import { call, now } from '../lib/api';
import { client, tellDid } from '../lib/data';
import { outbox, pack } from '../lib/offline';
import { toast } from '../ui/Toast';
import { Sitting, type Asked, type Needs } from './sitting';

const needs: Needs = {
  call, outbox, pack, now,
  changed: () => { void client.invalidateQueries({ queryKey: ['library'] }); void client.invalidateQueries({ queryKey: ['topic'] }); void client.invalidateQueries({ queryKey: ['idea'] }); },
  tell: (say, did) => (did ? tellDid(did) : toast({ say })),
};
outbox.onRead((read) => {
  needs.changed();
  // What the app could judge by itself was said at the time. Only what had to be read is news.
  const all = (read as Result[]).filter((r) => r.by === 'model'), n = (o: Result['outcome']) => all.filter((r) => r.outcome === o).length; if (!all.length) return;
  if (all.length === 1) { toast({ say: `Your answer was read. ${{ right: 'Right.', close: 'Close.', miss: 'Not yet, so it comes back soon.' }[all[0]!.outcome]}` }); return; }
  const each = [[n('right'), 'right'], [n('close'), 'close'], [n('miss'), 'to see again']].filter(([many]) => many).map((x) => x.join(' '));
  toast({ say: `${all.length} answers were read: ${each.length > 1 ? each.join(', ') : n('right') ? 'all right' : n('close') ? 'all close' : 'all to see again'}.` });
});

/** Looking something up in the library and coming back should find the same question, just as it was. */
const open = new Map<string, { it: Sitting; left: number }>(), LONG = 40 * 60_000;
export function useSitting(asked: Asked): Sitting {
  const key = JSON.stringify([asked.topic, asked.more, asked.first]);
  const [it] = useState(() => { const was = open.get(key), it = was && now() - was.left < LONG && was.it.view.phase !== 'end' ? was.it : new Sitting(needs, asked); open.clear(); open.set(key, { it, left: now() }); return it; });
  useSyncExternalStore(it.subscribe, () => it.view);
  useEffect(() => { if (it.view.step) void it.resume(); else void it.open(); const seen = () => (document.hidden ? it.hide() : it.show()); document.addEventListener('visibilitychange', seen); return () => { document.removeEventListener('visibilitychange', seen); it.hide(); const o = open.get(key); if (o) o.left = now(); }; }, [it, key]);
  // Undo, or a change made anywhere else in the app, refreshes everything the app has read. This is one of those things.
  useQuery({ queryKey: ['study', key], queryFn: async () => { await it.load(); return now(); }, networkMode: 'always', staleTime: 5 * 60_000, gcTime: 0, initialData: 0, initialDataUpdatedAt: () => Date.now() });
  return it;
}
