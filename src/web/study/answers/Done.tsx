import type { ReactNode, RefObject } from 'react';
import { Mic } from '../../talk/Mic';
import { Button } from '../../ui/Button';
import { useKeys } from '../keys';
import s from '../study.module.css';
import c from './answers.module.css';

/** The one button before an answer that was not typed, exactly where Next will be. */
export function Done({ ready, send, children }: { ready: boolean; send(): void; children?: ReactNode }) {
  useKeys({ Enter: ready ? send : undefined });
  return <div className={s.main}>{children}<Button look={ready ? 'main' : 'soft'} wide disabled={!ready} onClick={send}>Done</Button></div>;
}
/** Say it instead, where there is no box to type in. */
export const Talk = ({ onText, about, level }: { onText(text: string): void; about: string; level: RefObject<number> }) => <span className={c.talk}><Mic onText={onText} about={about} level={level} /></span>;
