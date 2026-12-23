/** Reading aloud and listening. */
import { VOICES } from '../../shared/voices.ts';
import { Fault, type Ctx } from '../env.ts';
import { hear, speak } from '../models/openrouter.ts';
import { isWebm, oggOf, opusIn } from './opus.ts';
import { speakable } from './speakable.ts';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const digest = async (s: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))).slice(0, 20), (b) => b.toString(16).padStart(2, '0')).join('');

/** Where to find a recording of these words, relative to the app's own address. Each is made once for each person and voice. */
export async function recording(ctx: Ctx, text: string, asked?: string): Promise<string> {
  const { db } = ctx, words = speakable(text);
  if (!/[\p{L}\p{N}]/u.test(words)) throw new Fault('bad_input', 'There is nothing in that to read aloud.');
  if (asked && !VOICES.some((v) => v.id === asked)) throw new Fault('bad_input', `There is no voice called ${asked}.`, `They are: ${VOICES.map((v) => v.id).join(', ')}.`);
  const liked = asked ?? (await db.prepare('SELECT voice FROM prefs WHERE owner=?').bind(ctx.owner).first<string>('voice')), voice = VOICES.find((v) => v.id === liked)?.id ?? VOICES[0].id;
  const key = await digest(`${ctx.owner}\n${voice}\n${words}`), url = `speech/${key}.mp3`, made = () => db.prepare('SELECT size FROM speech WHERE key=?').bind(key).first<number>('size');
  if (await made()) return url;
  // The app fetches a question's sound ahead of time and may ask again to play it. Whoever comes second waits, and nothing is paid for twice. A claim older than 20 s is from a call that died.
  const claim = async () => (await db.prepare('INSERT INTO speech(key, owner, file, created_at) VALUES(?1,?2,?3,?4) ON CONFLICT(key) DO UPDATE SET created_at=?4 WHERE size=0 AND created_at<?4-20000').bind(key, ctx.owner, url, Date.now()).run()).meta.changes > 0;
  for (let i = 0; !(await claim()); i++) { if (await made()) return url; if (i > 100) throw new Fault('model', 'That is still being recorded.', 'Try again in a moment.'); await wait(200); }
  try {
    const mp3 = await speak(ctx, words, voice);
    await ctx.env.FILES.put(url, mp3, { httpMetadata: { contentType: 'audio/mpeg' } });
    await db.prepare('UPDATE speech SET size=? WHERE key=?').bind(mp3.byteLength, key).run();
  } catch (e) { await db.prepare('DELETE FROM speech WHERE key=? AND size=0').bind(key).run(); throw e; }
  return url;
}

/** A recording, whole or in the pieces an iPhone asks for before it will play anything. */
export async function play(ctx: Ctx, key: string, range = ''): Promise<Response> {
  const size = await ctx.db.prepare('SELECT size FROM speech WHERE key=? AND owner=?').bind(key, ctx.owner).first<number>('size'), gone = new Fault('not_found', 'There is no such recording.', 'Ask for it again with `say`.');
  if (!size) throw gone;
  const headers: Record<string, string> = { 'content-type': 'audio/mpeg', 'accept-ranges': 'bytes', 'cache-control': 'private, max-age=31536000, immutable' }, asked = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
  let from = 0, to = size - 1;
  if (asked && (asked[1] || asked[2])) {
    if (asked[1]) { from = Number(asked[1]); if (asked[2]) to = Math.min(to, Number(asked[2])); } else from = Math.max(0, size - Number(asked[2]));
    if (from > to) return new Response(null, { status: 416, headers: { ...headers, 'content-range': `bytes */${size}` } });
    headers['content-range'] = `bytes ${from}-${to}/${size}`;
  }
  const file = await ctx.env.FILES.get(`speech/${key}.mp3`, { range: { offset: from, length: to - from + 1 } });
  if (!file) { await ctx.db.prepare('DELETE FROM speech WHERE key=?').bind(key).run(); throw gone; }
  return new Response(await file.arrayBuffer(), { status: headers['content-range'] ? 206 : 200, headers: { ...headers, 'content-length': String(to - from + 1) } });
}

/** What a recording really is. Browsers name it loosely, and the first bytes do not lie. */
function formatOf(b: Uint8Array): string | null {
  const at = (from: number, s: string) => [...s].every((c, i) => b[from + i] === c.charCodeAt(0));
  return isWebm(b) ? 'webm' : at(4, 'ftyp') ? 'm4a' : at(0, 'OggS') ? 'ogg' : at(0, 'RIFF') ? 'wav' : at(0, 'fLaC') ? 'flac' : at(0, 'ID3') || (b[0] === 0xff && (b[1]! & 0xe0) === 0xe0) ? 'mp3' : null;
}
const base64 = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };

/** The words in a recording. Nothing said is no words. */
export async function listen(ctx: Ctx, audio: string, said: string, about: string): Promise<string> {
  let sound = audio.replace(/^data:[^,]*,/, ''), bytes: Uint8Array;
  try { bytes = Uint8Array.from(atob(sound), (c) => c.charCodeAt(0)); } catch { throw new Fault('bad_input', 'That recording could not be read.', 'Send the sound as base64.'); }
  let format = formatOf(bytes) ?? said;
  const opus = format === 'webm' || format === 'm4a' ? opusIn(bytes) : null;
  if (opus) {
    // Opus spends almost nothing on silence, so a silent recording is known without asking anyone.
    if (opus.packets.every((p) => p.length < 12)) return '';
    [sound, format] = [base64(oggOf(opus)), 'ogg'];
  } else if (format === 'webm') throw new Fault('bad_input', 'That recording has no sound in it that can be read.', 'Record it as Opus or AAC.');
  return hear(ctx, sound, format, about);
}
