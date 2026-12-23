import { useEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { mediaUrl } from '../lib/offline';
import { useSlide } from './fit';
import { useSpeaker } from '../talk/speaker';
import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';
import c from './answers/answers.module.css';

/** A sound that belongs to the question. It plays when the question arrives, and again whenever it is asked for. */
export function Sound({ src, alt }: { src: string; alt: string }) {
  const speaker = useSpeaker(), sound = useRef<HTMLAudioElement | null>(null), words = src.startsWith('say:') ? src.slice(4) : '', latest = useRef(speaker); latest.current = speaker;
  const play = () => { if (words) void latest.current.say(words).catch(() => {}); else { sound.current ??= new Audio(); const a = sound.current; void mediaUrl(src).then((url) => { if (a.src !== url) a.src = url; a.currentTime = 0; return a.play(); }).catch(() => {}); } };
  useEffect(() => { play(); return () => { if (words) latest.current.stop(); sound.current?.pause(); }; }, [src]);
  return <p><Button size="small" onClick={play}><Icon name="sound" size={20} />{alt || 'Listen'}</Button></p>;
}
/** A photograph that belongs to the question takes the picture's place, and stays: they will want to look again once they know. */
export function Photo({ src, alt, slot, what }: { src: string; alt: string; slot: RefObject<HTMLElement | null>; /** Changes when the words around it do. */ what: string }) {
  const [url, setUrl] = useState(''), [room, setRoom] = useState<HTMLElement | null>(null), img = useRef<HTMLImageElement>(null); useSlide(img, what);
  useEffect(() => { setRoom(slot.current); let live = true, made = ''; void mediaUrl(src).then((u) => { if (u.startsWith('blob:')) made = u; if (live) setUrl(u); }); return () => { live = false; if (made) URL.revokeObjectURL(made); }; }, [src, slot]);
  return room && url ? createPortal(<img ref={img} src={url} alt={alt} className={c.photo} />, room) : null;
}
