import { useEffect, useRef, useState } from 'react';
import { isTouch } from '../lib/look';
import { Button } from '../ui/Button';
import { Sheet } from '../ui/Sheet';
import { pasted } from './files';
import s from './sheet.module.css';
import { hand } from './way';

/** A list from Quizlet, a spreadsheet or a message, as text. What Scry makes of it is shown before anything is added. */
export function Paste({ open, onClose }: { open: boolean; onClose(): void }) {
  const [text, setText] = useState(''), box = useRef<HTMLTextAreaElement>(null), touch = isTouch(), go = () => { const file = pasted(text); setText(''); onClose(); hand([file]); };
  // A phone brings its keyboard up only if this happens within the tap. Elsewhere the sheet first notes where to go back to.
  useEffect(() => { if (!open || touch) return; const id = setTimeout(() => box.current?.focus(), 50); return () => clearTimeout(id); }, [open]);
  return <Sheet open={open} onClose={onClose} title="Paste text"><form className={s.sheet} onSubmit={(e) => { e.preventDefault(); if (text.trim()) go(); }}>
    <textarea ref={box} className={s.paste} aria-label="Your text" autoFocus={touch} value={text} onChange={(e) => setText(e.target.value)} placeholder={'la casa\tthe house\nel perro\tthe dog'} spellCheck={false} autoCapitalize="off" autoCorrect="off" />
    <p className={s.note}>One pair to a line, or notes as you wrote them. In Quizlet, open your set and choose Export to copy it.</p>
    <Button type="submit" look="main" wide disabled={!text.trim()}>See what is in it</Button>
  </form></Sheet>;
}
