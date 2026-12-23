/** Pictures and sounds that come along with an import. */
import type { Env } from '../env.ts';

/** What a file is, from its first bytes. Its name and whatever it claims to be are not evidence. */
export function sniff(b: Uint8Array): string {
  const at = (i: number, s: string) => { for (let k = 0; k < s.length; k++) if (b[i + k] !== s.charCodeAt(k)) return false; return true; };
  if (b[0] === 0x89 && at(1, 'PNG\r\n\x1a\n')) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (at(0, 'GIF87a') || at(0, 'GIF89a')) return 'image/gif';
  if (at(0, 'RIFF') && at(8, 'WEBP')) return 'image/webp';
  if (at(0, 'RIFF') && at(8, 'WAVE')) return 'audio/wav';
  if (at(4, 'ftyp')) return at(8, 'avif') || at(8, 'avis') ? 'image/avif' : at(8, 'M4A') || at(8, 'M4B') ? 'audio/mp4' : 'video/mp4';
  if (at(0, 'ID3') || (b[0] === 0xff && (b[1]! & 0xe0) === 0xe0 && (b[1]! & 0x06) !== 0)) return 'audio/mpeg';
  if (b[0] === 0xff && (b[1]! & 0xf6) === 0xf0) return 'audio/aac';
  if (at(0, 'OggS')) return 'audio/ogg';
  if (at(0, 'fLaC')) return 'audio/flac';
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'video/webm';
  const head = new TextDecoder().decode(b.subarray(0, 600)); if (/^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*|<!DOCTYPE[^>]*>\s*)*<svg[\s>]/i.test(head)) return 'image/svg+xml';
  return '';
}
export const shows = (type: string) => /^image\/(png|jpeg|gif|webp|avif)$|^audio\//.test(type);

const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';
/** The same thing always gets the same ID for the same person, so bringing it twice stores it once. */
export async function sameId(kind: 'f' | 's' | 't' | 'i' | 'q' | 'a', owner: number, what: string): Promise<string> { const b = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${kind} ${owner} ${what}`))); return `${kind}_${Array.from(b.subarray(0, 10), (x) => ALPHABET[x & 31]).join('')}`; }

export async function store(env: Env, id: string, bytes: Uint8Array, type: string): Promise<void> { await env.FILES.put(`files/${id}`, bytes as unknown as ArrayBuffer, { httpMetadata: { contentType: type } }); }
