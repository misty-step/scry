import { QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { navigate } from 'wouter/use-browser-location';
import type { OpName } from '../../server/ops';
import { rememberLike } from '../../shared/memory';
import type { Did, Me } from '../../shared/types';
import { toast } from '../ui/Toast';
import { call, Problem, type In, type Out } from './api';
import { at } from './mount';
import { ahead, forgetReads, read } from './reads';

/** Without a connection a page is told so at once, instead of waiting for one. */
const again = (n: number, e: unknown) => n < 2 && !(e instanceof Problem && (e.code === 'offline' || (e.status >= 400 && e.status < 500)));
export const client = new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, gcTime: 30 * 60_000, retry: again, networkMode: 'always', refetchOnReconnect: 'always', refetchOnWindowFocus: true }, mutations: { retry: false, networkMode: 'always' } } });

/** Read something. The key is the operation and its input, so any change can refresh exactly what it touched. */
export const useGet = <N extends OpName>(name: N, input: In<N>, more: { enabled?: boolean; every?: number | false | ((data: Out<N> | undefined) => number | false); stale?: number } = {}) =>
  useQuery({ queryKey: [name, input], queryFn: ({ signal, queryKey }) => read(name, input, { signal, before: (kept) => { if (client.getQueryData(queryKey) === undefined) client.setQueryData(queryKey, kept, { updatedAt: 1 }); }, gone: () => client.getQueryCache().find({ queryKey })?.setState({ data: undefined, dataUpdatedAt: 0, status: 'pending' }) }), enabled: more.enabled, staleTime: more.stale, refetchInterval: typeof more.every === 'function' ? (q) => (more.every as (d: Out<N> | undefined) => number | false)(q.state.data as Out<N> | undefined) : more.every, placeholderData: (old) => old });

/** Change something. If it can be undone, the person is told what happened and offered Undo. */
export function useDo<N extends OpName>(name: N, o: { quiet?: boolean; done?: (out: Out<N>) => void } = {}) {
  const q = useQueryClient();
  return useMutation({
    mutationFn: (input: In<N>) => call(name, input),
    onSuccess(out) { void q.invalidateQueries(); const did = (out as { did?: Did }).did; if (did && !o.quiet) tellDid(did); o.done?.(out); },
    onError: tellProblem,
  });
}
export const tellDid = (did: Did) => toast({ say: did.say, act: { label: 'Undo', run: async () => { try { await call('undo', { event: did.event }); void client.invalidateQueries(); } catch (e) { tellProblem(e); } } } });
export const tellProblem = (e: unknown) => { const p = e instanceof Problem ? e : new Problem('broken', 'That did not work.', 'Try again.'); if (p.code === 'plan') toast({ say: p.message, bad: true, act: { label: 'See your plan', run: () => navigate(at('settings/plan')) } }); else if (p.code !== 'signed_out') toast({ say: [p.message, p.fix].filter(Boolean).join(' '), bad: true }); };

const KEPT = 'scry.me';
/** From here on every picture fades the way this person forgets. */
const known = (me: Me) => { rememberLike(me.mind); localStorage.setItem(KEPT, JSON.stringify(me)); return me; };
/** Who is signed in. Remembered on this device, so opening the app never flashes a sign-in page. */
export function useMe() {
  return useQuery({
    queryKey: ['me', {}], staleTime: 60_000,
    queryFn: async ({ signal }) => { return known(await call('me', {}, { signal })); },
    initialData: () => { try { const me = JSON.parse(localStorage.getItem(KEPT) ?? 'null') as Me | null; return me ? known(me) : undefined; } catch { return undefined; } }, initialDataUpdatedAt: 0,
  });
}
export const forgetMe = () => { localStorage.removeItem(KEPT); client.clear(); forgetReads(); };
/** Keep what they may want to read without a connection. */
export const keepAhead = () => ahead((name, input) => client.fetchQuery({ queryKey: [name, input], queryFn: ({ signal }) => read(name, input, { signal }), staleTime: 60_000 }));
