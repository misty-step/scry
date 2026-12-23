import { useEffect, useState } from 'react';
import { useSearch } from 'wouter';
import type { MyMe } from '../../shared/account';
import { call, now } from '../lib/api';
import { client, tellProblem } from '../lib/data';
import { Button } from '../ui/Button';
import { Row } from '../ui/Page';
import { toast } from '../ui/Toast';
import { Part } from './parts';
import { planWords } from './words';

/** What they have, until when, how much of the month is used, and one button. */
export function Money({ me }: { me: MyMe }) {
  const paid = new URLSearchParams(useSearch()).get('checkout') === 'done', [busy, setBusy] = useState(false), [since] = useState(Date.now), active = me.plan.state === 'active', w = planWords(me.plan, now(), me.tz);
  // Back from paying. The news travels separately and may be a few seconds behind.
  const [waiting, setWaiting] = useState(paid && !active);
  useEffect(() => {
    if (!paid) return; const done = () => { setWaiting(false); history.replaceState(null, '', location.pathname); };
    if (active) { done(); toast({ say: 'You are subscribed. Thank you.' }); return; }
    const t = setInterval(() => { if (Date.now() - since > 40_000) done(); else void client.invalidateQueries({ queryKey: ['me'] }); }, 1500); return () => clearInterval(t);
  }, [paid, active]);
  const go = async () => { setBusy(true); try { location.assign((await call('billing', { to: w.act.to })).url); } catch (e) { tellProblem(e); setBusy(false); } };
  // A page kept by the back button comes back exactly as it was left.
  useEffect(() => { const back = (e: PageTransitionEvent) => { if (e.persisted) setBusy(false); }; addEventListener('pageshow', back); return () => removeEventListener('pageshow', back); }, []);
  return <Part title="Plan" id="plan">
    {waiting ? <Row name="Finishing your payment" note="This takes a few seconds." /> : <Row name={w.is} note={w.note}><Button size="small" look={w.act.main ? 'main' : 'soft'} busy={busy} onClick={() => void go()}>{w.act.say}</Button></Row>}
    {w.used && <Row name={w.used.name} note={w.used.note}>{w.used.is}</Row>}
  </Part>;
}
