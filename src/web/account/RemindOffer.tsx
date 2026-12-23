import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { Button } from '../ui/Button';
import { Sheet } from '../ui/Sheet';
import { remind, sayYes } from './Daily';
import { HomeScreen } from './HomeScreen';
import { isAndroid, installed } from './device';
import { mine, useMine } from './mine';
import { useReach } from './push';
import s from './offer.module.css';
import { useInstall } from './start';
import { clock } from './words';

/** The day it was first offered here. It may come and go on the screen that day; after that the question was asked. */
const OFFERED = 'scry.offered-daily', today = () => new Date().toDateString();
const was = () => { const day = localStorage.getItem(OFFERED); return !!day && day !== today(); };

/** Offers the daily question once, after a first finished session, where this device can receive it. Shows nothing otherwise. */
export function RemindOffer() {
  const { data: me } = useMine(), [reach, look] = useReach(), install = useInstall(), [step, setStep] = useState<'ask' | 'on' | 'gone'>(was() ? 'gone' : 'ask'), [steps, setSteps] = useState(false), [busy, setBusy] = useState(false);
  const asking = step === 'ask' && !!me && !me.reminder.asked && (reach === 'ask' || reach === 'install' || reach === 'on');
  useEffect(() => { if (asking) localStorage.setItem(OFFERED, today()); }, [asking]);
  const yes = async () => {
    setBusy(true);
    try { if (reach === 'install') { await remind({ on: true }); setSteps(true); setStep('on'); return; } const here = await sayYes(reach, me!.reminder.key); look(); setStep(here || mine()?.reminder.on ? 'on' : 'gone'); } finally { setBusy(false); }
  };
  if (step === 'gone' || (step === 'ask' && !asking) || !me) return null;
  return <section className={s.offer}>
    {step === 'ask' ? <>
      <h2>Get one question a day?</h2>
      <div className={s.pair}><Button size="small" busy={busy} onClick={() => void yes()}>Yes</Button><Button look="bare" size="small" disabled={busy} onClick={() => { setStep('gone'); void remind({ on: false }); }}>Not now</Button></div>
    </> : reach === 'install' ? <>
      <h2>Scry goes on your Home Screen first</h2>
      <div className={s.pair}><Button size="small" onClick={() => setSteps(true)}>Show me how</Button></div>
    </> : <>
      <h2>It comes around {clock(me.reminder.minute)}</h2>
      <div className={s.pair}>{isAndroid && install && !installed() && <Button size="small" onClick={() => void install()}>Add to Home screen</Button>}<Link href="/settings/reminders" className={s.link}>Change</Link></div>
    </>}
    <Sheet open={steps} onClose={() => setSteps(false)} title="Add Scry to your Home Screen"><HomeScreen after /></Sheet>
  </section>;
}
