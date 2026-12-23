import type { UseQueryResult } from '@tanstack/react-query';
import type { MyMe } from '../../shared/account';
import { call, type In } from '../lib/api';
import { client, tellProblem, useMe } from '../lib/data';

export const useMine = () => useMe() as UseQueryResult<MyMe>;
const KEY = ['me', {}];
export const mine = () => client.getQueryData<MyMe>(KEY);
/** What the app knows about them, changed here at once. */
export function put(change: (m: MyMe) => MyMe) { const m = mine(); if (!m) return; const next = change(m); client.setQueryData(KEY, next); localStorage.setItem('scry.me', JSON.stringify(next)); }

let going = 0;
/** A switch moves when it is touched, not when the server has heard. If the server says no, it moves back and says why. */
export async function change<T>(now: (m: MyMe) => MyMe, tell: () => Promise<T>): Promise<T | null> {
  await client.cancelQueries({ queryKey: ['me'] }); put(now); going++;
  try { return await tell(); } catch (e) { tellProblem(e); return null; } finally { if (!--going) void client.invalidateQueries({ queryKey: ['me'] }); }
}
export const setPrefs = (to: Partial<MyMe['prefs']>) => change((m) => ({ ...m, prefs: { ...m.prefs, ...to } }), () => call('set_prefs', to as In<'set_prefs'>));
