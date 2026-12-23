/** What the server and the app both need to know about someone's account. */
import type { Me } from './types.ts';

/** One plan. The allowance is what a month may cost in model calls, in millionths of a dollar, and the trial's what the free week may: enough for a few topics of their own. */
export const PLAN = { cents: 500, allowanceMicros: 3_000_000, trialMicros: 1_500_000, graceDays: 7 } as const;
export const price = `$${PLAN.cents / 100}`;

/** `me`, with what only settings and the daily question need. */
export interface MyMe extends Me {
  /** The time zone kept for them ("UTC" until one is known), and whether they chose it or it follows the device. */
  zone: { kept: string; chosen: boolean };
  /** `on` with no devices: wanted, and waiting for a device that can receive it. `asked`: they have said yes or no before. */
  reminder: Me['reminder'] & { asked: boolean; chosen: boolean };
  /** `pays`: a card is on file, so there is something to manage. */
  plan: Me['plan'] & { pays: boolean };
  /** `added`: when it was let in, which tells two of one name apart. */
  agents: (Me['agents'][number] & { added: number })[];
  /** Whoever runs this Scry, who may read what people send. */
  runs: boolean;
}

/** Something a person sent from the feedback sheet, as whoever runs Scry reads it. So many at a time. */
export const NOTES = 40;
export interface Note { id: number; email: string; say: string; at: string; sentAt: number; picture: boolean }

/** Who a terminal or agent says it is, as a person reads it: "scry-cli@studio.local" is "Terminal on studio". Anything may claim any name, so it is only ever shown, never trusted. */
export function clientName(id: string): string {
  const clean = (s: string) => s.replace(/[^\p{L}\p{N} .,_()'’-]/gu, ' ').replace(/\s+/g, ' ').trim(), ours = /^scry(?:[-_ ]?(?:cli|terminal))?(?:@(.*))?$/is.exec(id), on = clean((ours?.[1] ?? '').replace(/\.(local|lan|home|localdomain)$/i, ''));
  return (ours ? 'Terminal' + (on && ` on ${on}`) : clean(id)).slice(0, 60).trim() || 'An agent';
}
