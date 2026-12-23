/** Things attached to a message. Each goes on its way as soon as it is chosen, so sending rarely has to wait. */
import { useEffect, useRef, useState } from 'react';
import { Problem, upload } from '../lib/api';

export interface Attached { key: number; name: string; blob: Blob; /** An address to show it from, when it is a picture. */ preview: string; /** How much has gone, 0 to 1. */ share: number; id?: string; problem?: Problem }
/** A long text that was pasted is a file too: it would drown the box. */
export const LONG_TEXT = 1600;
/** Files in one message. */
export const MOST = 12;
/** The long side a photograph is sent at. A page of small print is still sharp, and it goes ten times sooner. */
const SIDE = 2400;

/** What is sent has a name: the server shows it, and uses it when it has nothing better to go by. */
export const named = (blob: Blob, name: string) => (blob instanceof File && blob.name === name ? blob : new File([blob], name, { type: blob.type }));

async function smaller(file: Blob & { name?: string }): Promise<Blob> {
  if (!/^image\/(jpeg|png|webp|heic|heif)$/.test(file.type) || file.size < 700_000) return file;
  try {
    const image = await createImageBitmap(file, { imageOrientation: 'from-image' }), scale = Math.min(1, SIDE / Math.max(image.width, image.height)), canvas = Object.assign(document.createElement('canvas'), { width: Math.round(image.width * scale), height: Math.round(image.height * scale) });
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height); image.close();
    const made = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.86)); return made && made.size < file.size ? made : file;
  } catch { return file; }
}

export function useFiles() {
  const [list, setList] = useState<Attached[]>([]), all = useRef<Attached[]>([]), going = useRef(new Map<number, Promise<void>>()), n = useRef(0);
  const set = (next: Attached[]) => { all.current = next; setList(next); }, change = (key: number, to: Partial<Attached>) => set(all.current.map((a) => (a.key === key ? { ...a, ...to } : a)));
  const start = (key: number) => {
    const it = all.current.find((a) => a.key === key); if (!it) return;
    change(key, { problem: undefined, share: 0 });
    going.current.set(key, smaller(it.blob).then(async (blob) => { const { id } = await upload(named(blob, it.name), (share) => change(key, { share })); change(key, { id, share: 1 }); }).catch((e: unknown) => { change(key, { problem: e instanceof Problem ? e : new Problem('broken', 'That file did not go through.', 'Try again.') }); }));
  };
  const add = (files: Iterable<File>) => {
    const some = [...files].map((f): Attached => ({ key: ++n.current, name: f.name || 'Picture', blob: f, preview: /^image\/(?!heic|heif)/.test(f.type) ? URL.createObjectURL(f) : '', share: 0 }));
    set([...all.current, ...some]); for (const a of some) start(a.key);
  };
  const drop = (a: Attached) => { if (a.preview) URL.revokeObjectURL(a.preview); going.current.delete(a.key); };
  const remove = (keys: number[]) => { for (const a of all.current) if (keys.includes(a.key)) drop(a); set(all.current.filter((a) => !keys.includes(a.key))); };
  /** These, once each has gone or cannot. One taken away meanwhile is not among them. */
  const settled = async (keys: number[]) => { await Promise.all(keys.map((k) => going.current.get(k))); return all.current.filter((a) => keys.includes(a.key)); };
  // What could not go while offline goes when there is a connection again.
  useEffect(() => { const back = () => { for (const a of all.current) if (a.problem) start(a.key); }; addEventListener('online', back); return () => { removeEventListener('online', back); for (const a of all.current) if (a.preview) URL.revokeObjectURL(a.preview); }; }, []);
  return { list, add, remove, settled, again: start };
}
