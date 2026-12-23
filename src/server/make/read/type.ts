/** What a file is, from its bytes. Its name and the type a browser gave it are only claims. */
export type Sort = 'image' | 'audio' | 'video' | 'pdf' | 'book' | 'office' | 'page' | 'text' | 'other';
export interface Type { type: string; sort: Sort }

const latin = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, Math.min(to, b.length)));
const has = (b: Uint8Array, word: string, within = b.length) => { const w = [...word].map((c) => c.charCodeAt(0)), end = Math.min(b.length, within) - w.length; for (let i = b.indexOf(w[0]!); i >= 0 && i <= end; i = b.indexOf(w[0]!, i + 1)) if (w.every((c, k) => b[i + k] === c)) return true; return false; };

export function typeOf(b: Uint8Array): Type {
  const head = latin(b, 0, 16), brand = head.slice(4, 8) === 'ftyp' ? head.slice(8, 12) : '';
  if (head.startsWith('\x89PNG')) return { type: 'image/png', sort: 'image' };
  if (head.startsWith('\xff\xd8\xff')) return { type: 'image/jpeg', sort: 'image' };
  if (head.startsWith('GIF8')) return { type: 'image/gif', sort: 'image' };
  if (head.startsWith('RIFF')) return head.slice(8, 12) === 'WEBP' ? { type: 'image/webp', sort: 'image' } : head.slice(8, 12) === 'WAVE' ? { type: 'audio/wav', sort: 'audio' } : { type: '', sort: 'other' };
  if (/^avi[fs]$/.test(brand)) return { type: 'image/avif', sort: 'image' };
  if (/^(?:hei[cxms]|hev[cx]|mif1|msf1)$/.test(brand)) return { type: 'image/heic', sort: 'image' };
  if (/^M4[AB] $/.test(brand)) return { type: 'audio/mp4', sort: 'audio' };
  // Told only the start of a long video, whose list of tracks comes last, this takes it for what it most likely is.
  if (brand) return has(b, 'vide') || !has(b, 'moov') ? { type: brand === 'qt  ' ? 'video/quicktime' : 'video/mp4', sort: 'video' } : { type: 'audio/mp4', sort: 'audio' };
  if (head.startsWith('\x1aE\xdf\xa3')) return has(b, 'V_', 8192) ? { type: 'video/webm', sort: 'video' } : { type: 'audio/webm', sort: 'audio' };
  if (head.startsWith('OggS')) return { type: 'audio/ogg', sort: 'audio' };
  if (head.startsWith('fLaC')) return { type: 'audio/flac', sort: 'audio' };
  if (b[0] === 0xff && (b[1]! & 0xf6) === 0xf0) return { type: 'audio/aac', sort: 'audio' };
  if (head.startsWith('ID3') || (b[0] === 0xff && (b[1]! & 0xe0) === 0xe0 && (b[1]! & 0x06) !== 0)) return { type: 'audio/mpeg', sort: 'audio' };
  if (has(b, '%PDF-', 1024)) return { type: 'application/pdf', sort: 'pdf' };
  if (head.startsWith('PK\x03\x04')) return has(b, 'application/epub+zip', 120) ? { type: 'application/epub+zip', sort: 'book' } : has(b, 'word/document.xml') || has(b, 'ppt/slides/') ? { type: 'application/vnd.openxmlformats', sort: 'office' } : { type: 'application/zip', sort: 'other' };
  const text = plainText(b); if (text === null) return { type: '', sort: 'other' };
  return /^\s*(?:<\?xml[^>]*>\s*)?<(?:!doctype html|html)\b/i.test(text.slice(0, 400)) ? { type: 'text/html', sort: 'page' } : { type: 'text/plain', sort: 'text' };
}

/** The words of a text file, or null when it is not one. */
export function plainText(b: Uint8Array): string | null {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
  if (b.subarray(0, 4096).includes(0)) return null;
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b).replace(/^\ufeff/, ''); } catch { return new TextDecoder('windows-1252').decode(b); }
}

/** How large a picture is when it is shown the right way up. Null when its header says nothing we know. */
export function sizeOf(b: Uint8Array): { width: number; height: number } | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  try {
    if (b[0] === 0x89) return { width: v.getUint32(16), height: v.getUint32(20) };
    if (b[0] === 0x47) return { width: v.getUint16(6, true), height: v.getUint16(8, true) };
    if (b[0] === 0x52) {
      const kind = latin(b, 12, 16);
      if (kind === 'VP8X') return { width: 1 + (v.getUint32(24, true) & 0xffffff), height: 1 + (v.getUint32(27, true) & 0xffffff) };
      if (kind === 'VP8L') { const n = v.getUint32(21, true); return { width: 1 + (n & 0x3fff), height: 1 + ((n >> 14) & 0x3fff) }; }
      return { width: v.getUint16(26, true) & 0x3fff, height: v.getUint16(28, true) & 0x3fff };
    }
    if (b[0] !== 0xff) return null;
    let turned = false;
    for (let at = 2; at < b.length - 9;) {
      if (b[at] !== 0xff) { at++; continue; }
      const mark = b[at + 1]!, size = v.getUint16(at + 2);
      if (mark === 0xe1 && latin(b, at + 4, at + 8) === 'Exif') turned = sideways(v, at + 10);
      if (mark >= 0xc0 && mark <= 0xcf && mark !== 0xc4 && mark !== 0xc8 && mark !== 0xcc) { const height = v.getUint16(at + 5), width = v.getUint16(at + 7); return turned ? { width: height, height: width } : { width, height }; }
      at += 2 + size;
    }
  } catch { /* cut short */ }
  return null;
}
/** Phones save a photo as the sensor saw it, and note beside it which way was up. */
function sideways(v: DataView, tiff: number): boolean {
  const little = v.getUint16(tiff) === 0x4949, at = tiff + v.getUint32(tiff + 4, little), n = v.getUint16(at, little);
  for (let i = 0; i < n; i++) if (v.getUint16(at + 2 + i * 12, little) === 0x0112) return v.getUint16(at + 10 + i * 12, little) >= 5;
  return false;
}
