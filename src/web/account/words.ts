/** What settings says about time and money. Plain functions, so every state can be read in a test. */
import { price, type MyMe } from '../../shared/account';
import type { Calibration } from '../../shared/types';

const DAY = 86_400_000;
const midnight = (at: number, tz: string) => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(at).map((x) => [x.type, Number(x.value)])); return Date.UTC(p.year!, p.month! - 1, p.day); };
/** How many midnights from now: 0 today, 1 tomorrow, -1 yesterday. */
export const daysTo = (at: number, now: number, tz: string) => Math.round((midnight(at, tz) - midnight(now, tz)) / DAY);
/** "today", "tomorrow", "Tuesday", "January 22". */
export function dayOf(at: number, now: number, tz: string): string {
  const d = daysTo(at, now, tz); if (d === 0) return 'today'; if (d === 1) return 'tomorrow'; if (d === -1) return 'yesterday';
  return new Intl.DateTimeFormat('en-US', { timeZone: tz, ...(d > 1 && d < 7 ? { weekday: 'long' } : { month: 'long', day: 'numeric' }) }).format(at);
}
const on = (day: string) => (/^(to|yester)/.test(day) ? day : 'on ' + day);
/** "just now", "3 hours ago", "yesterday", "on January 22". */
export function since(at: number, now: number, tz: string): string {
  const m = Math.floor((now - at) / 60_000); if (m < 2) return 'just now'; if (m < 60) return `${m} minutes ago`;
  if (daysTo(at, now, tz) === 0) { const h = Math.floor(m / 60); return h === 1 ? 'an hour ago' : `${h} hours ago`; }
  return on(dayOf(at, now, tz));
}

/** Under an agent's name: that it only reads, if so, and when it was here. `twin`: another goes by the same name, so the day each came tells them apart, and which was never used again. */
export function agentWords(a: MyMe['agents'][number], twin: boolean, now: number, tz: string): string {
  const came = 'added ' + since(a.added, now, tz), used = a.lastUsed ? 'used ' + since(a.lastUsed, now, tz) : 'not used yet', soon = a.added + 3_600_000;
  const said = (a.writes ? '' : 'reads only · ') + (!twin ? used : a.lastUsed > soon ? `${came} · ${used}` : now > soon ? came + ', not used since' : came);
  return said[0]!.toUpperCase() + said.slice(1);
}

/** What signing out would lose: answers and things said offline, which only this device has. */
export function notSent(answers: number, said: number, changes = 0): string {
  if (changes) return 'Some of your work from when you were offline is still on this device. Open your library online to send it. Signing out now loses it.';
  const some = (n: number, one: string) => (n === 1 ? (one[0] === 'a' ? 'an ' : 'a ') + one : n ? `${n} ${one}s` : ''), it = answers + said === 1;
  return `This device still has ${[some(answers, 'answer'), some(said, 'message')].filter(Boolean).join(' and ')} from when you were offline. Open your library online and ${it ? 'it goes' : 'they go'}. Signing out now loses ${it ? 'it' : 'them'}.`;
}

const PARTS: [number, string][] = [[0.02, 'almost nothing'], [0.17, 'about a tenth'], [0.29, 'about a quarter'], [0.42, 'about a third'], [0.58, 'about half'], [0.71, 'about two thirds'], [0.86, 'about three quarters'], [0.99, 'nearly all'], [Infinity, 'all of it']];
export const partOf = (used: number, all: number) => PARTS.find(([below]) => used / Math.max(1, all) < below)![1];

export interface PlanWords { is: string; note: string; act: { say: string; to: 'subscribe' | 'manage'; main: boolean }; used: { name: string; note: string; is: string } | null }
/** What they have, until when, and the one thing to do about it. */
export function planWords(p: MyMe['plan'], now: number, tz: string): PlanWords {
  const day = dayOf(p.until, now, tz), all = p.used >= p.allowance * 0.99, near = daysTo(p.until, now, tz) <= 2, subscribe = (main: boolean) => ({ say: 'Subscribe', to: 'subscribe' as const, main }), manage = (say = 'Manage', main = false) => ({ say, to: 'manage' as const, main });
  const used = !p.open ? null : { name: p.state === 'trial' ? 'Used so far' : 'Used this month', is: partOf(p.used, p.allowance), note: !all ? 'For new topics, feedback and chat.' : p.state === 'active' && !p.cancels ? `Studying still works. Scry can make new things again ${on(day)}.` : 'Studying still works. Making new things needs a plan.' };
  if (p.state === 'trial') return p.pays ? { is: `Free until ${day}`, note: `Then ${price} a month.`, act: manage(), used } : { is: `Free until ${day}`, note: `If you subscribe now, billing starts today at ${price} a month. Cancel any time.`, act: subscribe(near || all), used };
  if (p.state === 'active') return p.cancels ? { is: `Ends ${on(day)}`, note: 'You will not be charged again.', act: manage(), used } : { is: `${price} a month`, note: `Renews ${on(day)}.`, act: manage(), used };
  if (p.state === 'past_due') return p.open ? { is: 'Your card was declined', note: `Nothing stops until ${day}. A working card settles it.`, act: manage('Update card', true), used } : { is: 'Your card was declined', note: 'Everything you have is still here. A working card starts it again.', act: manage('Update card', true), used };
  return { is: p.pays ? 'Your plan has ended' : 'Your free week has ended', note: `Everything you have is still here, and can be exported. ${price} a month to go on studying.`, act: subscribe(true), used };
}

/** One honest sentence, or nothing while there is too little to go on. The chance it named most often says the most. */
export function honest(c: Calibration): string {
  const b = c.bins.filter((x) => x.expected >= 0.5).sort((x, y) => y.n - x.n)[0]; if (!b || b.n < 40) return '';
  return `Of the ${b.n.toLocaleString('en-US')} answers Scry gave you a ${Math.round(b.expected * 100)}% chance of, you got ${Math.round(b.actual * b.n).toLocaleString('en-US')}.`;
}

export const clock = (minute: number) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', hour: 'numeric', minute: '2-digit' }).format(minute * 60_000);
/** "America/Chicago" → "Chicago" */
export const cityOf = (tz: string) => (tz === 'Etc/UTC' ? 'UTC' : tz.split('/').pop()!.replaceAll('_', ' '));
