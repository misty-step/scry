import { useEffect, useState } from 'react';
import { useLocation } from 'wouter';
import { tellProblem } from '../lib/data';
import { Button } from '../ui/Button';
import { Sheet } from '../ui/Sheet';
import { installed, isApple } from './device';
import { keepUp, onOpened } from './keep';
import { mine, useMine } from './mine';
import { listenHere, useReach } from './push';
import s from './settings.module.css';

export function Always() {
  const [, go] = useLocation();
  useEffect(() => keepUp(mine), []);
  useEffect(() => onOpened(go), [go]);
  return <PickUp />;
}

const ASKED = 'scry.picked';
/** They said yes in Safari, where an iPhone sends nothing, and have now opened Scry from their Home Screen. One tap finishes it. */
function PickUp() {
  const { data: me } = useMine(), [reach, look] = useReach(), [done, setDone] = useState(() => !isApple || !installed() || !!localStorage.getItem(ASKED)), [busy, setBusy] = useState(false);
  const close = () => { localStorage.setItem(ASKED, '1'); setDone(true); };
  const allow = async () => { setBusy(true); try { await listenHere(me!.reminder.key); close(); } catch (e) { tellProblem(e); close(); } finally { setBusy(false); look(); } };
  return <Sheet open={!done && reach === 'ask' && !!me?.reminder.on} onClose={close} title="Get your daily question here">
    <div className={s.sheet}><p className={s.after}>Your iPhone will ask once whether Scry may send notifications.</p><Button look="main" wide busy={busy} onClick={() => void allow()}>Allow</Button><Button look="bare" onClick={close}>Not now</Button></div>
  </Sheet>;
}
