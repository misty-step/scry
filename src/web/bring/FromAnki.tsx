import { useState } from 'react';
import { Button } from '../ui/Button';
import { Segments } from '../ui/Field';
import { Sheet } from '../ui/Sheet';
import s from './sheet.module.css';

type On = 'computer' | 'iphone' | 'android';
/** Which Anki they have here is the one they most likely mean. */
const here = (): On => (/android/i.test(navigator.userAgent) ? 'android' : /iphone|ipad/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /mac/i.test(navigator.userAgent)) ? 'iphone' : 'computer');
const WHERE: { value: On; label: string }[] = [{ value: 'computer', label: 'Computer' }, { value: 'iphone', label: 'iPhone' }, { value: 'android', label: 'Android' }];
const STEPS: Record<On, React.ReactNode[]> = {
  computer: [<>Choose <b>File</b>, then <b>Export</b>.</>, <>Keep <b>Anki Collection Package</b>, and leave <b>Include Media</b> on.</>],
  iphone: [<>On your list of decks, tap <b>Add/Export</b>.</>, <>Choose <b>Export to Share</b>, then <b>Save to Files</b>.</>],
  android: [<>Open the menu on your list of decks and choose <b>Export collection</b>.</>, <>Leave scheduling and media on, and save the file.</>],
};
/** How to get everything out of Anki, in its own words, and then straight to the file. */
export function FromAnki({ open, onClose, onPick }: { open: boolean; onClose(): void; onPick(): void }) {
  const [on, setOn] = useState(here);
  return <Sheet open={open} onClose={onClose} title="Get it out of Anki"><div className={s.sheet}>
    <Segments label="Where you have Anki" value={on} options={WHERE} onChange={(v) => setOn(v)} />
    <div className={s.each}>{WHERE.map((w) => <ol key={w.value} className={s.steps} data-off={w.value !== on || undefined}>{STEPS[w.value].map((x, i) => <li key={i}><span aria-hidden>{i + 1}</span><p>{x}</p></li>)}</ol>)}</div>
    <p className={s.note}>Your reviews and due dates are in that file. Nothing in Anki changes.</p>
    <Button look="main" wide onClick={onPick}>Choose the file</Button>
  </div></Sheet>;
}
