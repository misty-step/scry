import { useEffect, useState } from 'react';
import type { MyMe } from '../../shared/account';
import { call, now, Problem } from '../lib/api';
import { tellProblem } from '../lib/data';
import { Button } from '../ui/Button';
import { Switch } from '../ui/Field';
import { Row } from '../ui/Page';
import { Sheet } from '../ui/Sheet';
import { toast } from '../ui/Toast';
import { HomeScreen } from './HomeScreen';
import { change } from './mine';
import { Part } from './parts';
import { listenHere, stopHere, useReach, type Reach } from './push';
import s from './settings.module.css';
import { clock, dayOf } from './words';

export const remind = (to: { on?: boolean; minute?: number | null; pause?: number }) => change((m) => ({ ...m, reminder: { ...m.reminder, asked: true, ...(to.on === undefined ? {} : { on: to.on }), ...(to.minute === undefined ? {} : { chosen: to.minute !== null, minute: to.minute ?? m.reminder.minute }), ...(to.pause === undefined ? {} : { pausedUntil: to.pause ? now() + to.pause * 86_400_000 : 0 }) } }), () => call('remind', to));
/** Say yes, and let this device have it if it can. The browser's own question must follow the tap directly. */
export async function sayYes(reach: Reach | null, key: string): Promise<boolean> {
  if (reach !== 'ask') { await remind({ on: true }); return false; }
  try { await listenHere(key); return true; } catch (e) { if (e instanceof Problem && e.code === 'blocked') await remind({ on: true }); tellProblem(e); return false; }
}

/** Why nothing arrives here, and what would change that. */
const HERE: Partial<Record<Reach, string>> = { blocked: 'Notifications are off for Scry in this browser’s settings.', none: 'This browser cannot receive it. Open Scry on your phone.', install: 'It needs Scry on your Home Screen first.', ask: 'Not allowed on this device yet.' };

/** One question a day: whether, when, and where. */
export function Daily({ me }: { me: MyMe }) {
  const r = me.reminder, [reach, look] = useReach(), [busy, setBusy] = useState(false), [steps, setSteps] = useState(false), here = reach === 'on', paused = r.pausedUntil > now();
  const act = async (f: () => Promise<unknown>) => { setBusy(true); try { await f(); } catch (e) { tellProblem(e); } finally { setBusy(false); look(); } };
  const [minute, setMinute] = useState(r.minute); useEffect(() => setMinute(r.minute), [r.minute]);
  const keep = () => { if (minute !== r.minute) void remind({ minute }); };
  return <Part title="Daily question" id="reminders">
    <Row name="Ask me one a day"><Switch label="Ask me one a day" on={r.on} disabled={busy} onChange={(on) => void act(async () => { if (on) { await sayYes(reach, r.key); if (reach === 'install') setSteps(true); } else await remind({ on: false }); })} /></Row>
    {r.on && <>
      <Row name="When I usually study" note={r.chosen ? undefined : `About ${clock(r.minute)}`}><Switch label="When I usually study" on={!r.chosen} onChange={(usual) => void remind({ minute: usual ? null : r.minute })} /></Row>
      {r.chosen && <Row name="Time" htmlFor="ask-at"><input id="ask-at" type="time" required className={s.time} value={`${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`} onChange={(e) => { const [h, m] = e.target.value.split(':').map(Number); if (h !== undefined && m !== undefined && !Number.isNaN(h + m)) setMinute(h * 60 + m); }} onBlur={keep} onKeyDown={(e) => { if (e.key === 'Enter') keep(); }} /></Row>}
      {reach && !here && <Row name="This device" note={HERE[reach]}>{reach === 'ask' ? <Button size="small" disabled={busy} onClick={() => void act(() => listenHere(r.key))}>Allow</Button> : reach === 'install' ? <Button size="small" onClick={() => setSteps(true)}>Show me how</Button> : null}</Row>}
      {here && <Row name="This device" note={r.devices > 1 ? `And ${r.devices - 1} other${r.devices > 2 ? 's' : ''}` : undefined}>
        <Button size="small" disabled={busy} onClick={() => void act(() => call('push_test', {}))}>Send one now</Button>{r.devices > 1 && <Button size="small" disabled={busy} onClick={() => void act(async () => { await stopHere(); await remind({}); })}>Stop here</Button>}
      </Row>}
      <Row name={paused ? `Quiet until ${dayOf(r.pausedUntil, now(), me.tz)}` : 'A week off'}><Button size="small" onClick={() => { void remind({ pause: paused ? 0 : 7 }); if (!paused) toast({ say: `Next one ${dayOf(now() + 7 * 86_400_000, now(), me.tz)} at ${clock(r.minute)}.`, act: { label: 'Undo', run: () => void remind({ pause: 0 }) } }); }}>{paused ? 'Start again' : 'Pause'}</Button></Row>
    </>}
    <Sheet open={steps} onClose={() => setSteps(false)} title="Add Scry to your Home Screen"><HomeScreen after /></Sheet>
  </Part>;
}
