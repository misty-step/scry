import { ready } from './account/ready.ts';
import { reminders } from './account/reminders.ts';
import { sync } from './bring/sync.ts';
import type { Env } from './env.ts';
import { minds } from './learn/morning.ts';
import { prepare } from './lesson/ahead.ts';
import { rescue } from './make/jobs.ts';
import { report } from './telemetry.ts';

/** Every minute. Each area does its own share and must be quick when there is nothing to do. One failing does not stop the others. */
export async function tick(env: Env, now: number): Promise<void> {
  for (const [name, run] of Object.entries({ rescue, ready, reminders, sync, prepare, minds })) await run(env, now).catch((e: unknown) => { console.error('tick', name, e); return report(env, e, { route: 'cron/' + name, part: 'cron' }); });
}
