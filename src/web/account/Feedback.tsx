import { lazy, Suspense, useEffect, useState } from 'react';
import { tellProblem } from '../lib/data';
import { mount } from '../lib/mount';
import { Always } from './Always';
import type { Shot } from './snapshot';

const sheet = () => import('./Say'), Say = lazy(() => sheet().then((m) => ({ default: m.Say })));
interface Asked { n: number; shot: Shot; at: string }
let ask = () => {}, n = 0;
/** Ask for the feedback sheet from anywhere: it takes a picture of the screen first, then opens. A screen too broken for a picture can still be written about. */
export function openFeedback(): void { ask(); }

/** Mounted once, in App, for as long as someone is signed in. So what has to go on all that time lives here too. */
export function FeedbackHost() {
  const [asked, setAsked] = useState<Asked | null>(null), [open, setOpen] = useState(false);
  useEffect(() => {
    ask = () => void (async () => { const [{ shoot }] = await Promise.all([import('./snapshot'), sheet()]), shot = await shoot().catch(() => ({ w: innerWidth, h: innerHeight, picture: Promise.resolve(null) })); setAsked({ n: ++n, shot, at: '/' + location.pathname.slice(mount.length) + location.search }); setOpen(true); })().catch(tellProblem);
    return () => { ask = () => {}; };
  }, []);
  return <><Always />{asked && <Suspense><Say key={asked.n} shot={asked.shot} at={asked.at} open={open} onClose={() => setOpen(false)} /></Suspense>}</>;
}
