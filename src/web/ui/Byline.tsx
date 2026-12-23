import { useState } from 'react';
import { IconButton } from './Button';
import s from './byline.module.css';

const who = (by: string) => (by === 'you' ? 'you' : by.startsWith('agent:') ? by.slice(6) : 'Scry');
const day = (at: number) => new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'long', ...(new Date(at).getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
/** Who made something and when, and its ID to copy. On every topic, idea and question. */
export function Byline({ by, at, id }: { by: string; at: number; id: string }) {
  const [copied, setCopied] = useState(false);
  return <p className={s.byline}><span>By {who(by)}, {day(at)}</span><IconButton icon={copied ? 'check' : 'copy'} label={copied ? 'Copied' : `Copy ID ${id}`} onClick={() => { void navigator.clipboard.writeText(id).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1400); }); }} /></p>;
}
